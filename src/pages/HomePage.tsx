import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { locationSupplyThresholdsApi, skusApi } from "../services/catalogueApi";
import { replenishmentApi } from "../services/replenishmentApi";
import { useInvoices } from "../hooks/useInvoices";
import { Icon } from "../components/ui/Icon";
import { useProperties } from "../hooks/useProperties";
import { useAuth } from "../contexts/useAuth";
import { usePermissions } from "../hooks/usePermissions";
import { formatCurrency } from "../utils/format";
import type { Invoice, LocationLowStockRow, Sku, UnbilledLine } from "../types";
import { SectionHeader } from "../components/ui/SectionHeader";
import { EmptyState } from "../components/ui/EmptyState";
import { buildRunningLow, groupWaitingByClient } from "../utils/homeSummary";

const MAX_OVERDUE_INVOICES = 10;
const MAX_RUNNING_LOW = 6;
const MAX_WAITING_CLIENTS = 5;

type OverdueInvoiceSummary = Invoice & {
  daysOverdue: number;
  dueDateLabel: string;
  dueDateMs: number;
};

const parseDateAtLocalMidnight = (value: string): Date | null => {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }
  parsed.setHours(0, 0, 0, 0);
  return parsed;
};

export const HomePage: React.FC = () => {
  const { user } = useAuth();
  // Charges and invoices are for people who can see money and open Billing (not Housekeepers).
  const { canSeeBilling, canManageStock } = usePermissions();
  const {
    invoices,
    loading: invoicesLoading,
    error: invoicesError,
    refresh: refreshInvoices,
  } = useInvoices(canSeeBilling);
  const {
    properties,
    isLoaded: propertiesLoaded,
    error: propertiesError,
    refresh: refreshProperties,
  } = useProperties();
  const [lowStock, setLowStock] = useState<LocationLowStockRow[]>([]);
  const [unbilledLines, setUnbilledLines] = useState<UnbilledLine[]>([]);
  const [skus, setSkus] = useState<Sku[]>([]);
  const [statsLoaded, setStatsLoaded] = useState(false);
  const [statsError, setStatsError] = useState<string | null>(null);
  const navigate = useNavigate();
  const isMountedRef = useRef(true);
  const dashboardRequestIdRef = useRef(0);

  useEffect(() => {
    // Re-arm on every mount: React StrictMode (dev) mounts, unmounts, then mounts again, and a guard
    // that is only ever cleared would ignore every response and leave Home "Loading…" forever.
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      dashboardRequestIdRef.current += 1;
    };
  }, []);

  const loadDashboardStats = useCallback(async () => {
    const requestId = ++dashboardRequestIdRef.current;
    setStatsLoaded(false);
    setStatsError(null);
    try {
      const [lows, unbilled, allSkus] = await Promise.all([
        locationSupplyThresholdsApi.listLowStock(),
        // Charges are only for people who can see money and open Billing (not Housekeepers).
        canSeeBilling ? replenishmentApi.listUnbilled() : Promise.resolve([] as UnbilledLine[]),
        skusApi.getAll(),
      ]);
      if (!isMountedRef.current || requestId !== dashboardRequestIdRef.current) {
        return;
      }
      setLowStock(lows);
      setUnbilledLines(unbilled);
      setSkus(allSkus);
      setStatsLoaded(true);
    } catch (err) {
      if (!isMountedRef.current || requestId !== dashboardRequestIdRef.current) {
        return;
      }
      setStatsError(
        err instanceof Error ? err.message : "Couldn't load dashboard data."
      );
    }
  }, [canSeeBilling]);

  useEffect(() => {
    void loadDashboardStats();
  }, [loadDashboardStats]);

  const visibleProperties = useMemo(() => {
    if (!user) return properties;
    if (user.teamRole === "owner") return properties;
    if (!user.allowedPropertyIds || user.allowedPropertyIds.length === 0) {
      return properties;
    }
    return properties.filter((property) => user.allowedPropertyIds!.includes(property.id));
  }, [properties, user]);

  const hasPropertyRestrictions =
    Boolean(user) &&
    user?.teamRole !== "owner" &&
    Boolean(user?.allowedPropertyIds && user.allowedPropertyIds.length > 0);

  const allowedPropertyIds = useMemo(
    () => new Set(visibleProperties.map((property) => property.id)),
    [visibleProperties]
  );

  const visibleUnbilledLines = useMemo(() => {
    if (!hasPropertyRestrictions) return unbilledLines;
    return unbilledLines.filter((line) => {
      const propertyId = line.property?.id;
      return propertyId ? allowedPropertyIds.has(propertyId) : true;
    });
  }, [allowedPropertyIds, hasPropertyRestrictions, unbilledLines]);

  const visibleInvoices = useMemo(() => {
    if (!hasPropertyRestrictions) return invoices;
    return invoices.filter((invoice) => {
      const invoicePropertyIds = [
        ...(invoice.lines?.map((line) => line.propertyId).filter((propertyId): propertyId is string => Boolean(propertyId)) ?? []),
        ...(invoice.items?.map((item) => item.propertyId).filter((propertyId): propertyId is string => Boolean(propertyId)) ?? []),
      ];
      if (invoicePropertyIds.length === 0) {
        return true;
      }
      return invoicePropertyIds.some((propertyId) =>
        allowedPropertyIds.has(propertyId)
      );
    });
  }, [allowedPropertyIds, hasPropertyRestrictions, invoices]);

  const stats = useMemo(() => {
    const runningLow = buildRunningLow(lowStock, skus, MAX_RUNNING_LOW);
    const waitingClients = groupWaitingByClient(visibleUnbilledLines);

    const hasStockOnHand = skus.some((s) => {
      const hands = s.stockOnHands?.length
        ? s.stockOnHands
        : s.stockOnHand
          ? [s.stockOnHand]
          : [];
      return hands.some((h) => Number(h.quantity) > 0);
    });

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    let invalidOverdueDateCount = 0;
    const allOverdueInvoices: OverdueInvoiceSummary[] = [];

    for (const invoice of visibleInvoices) {
      if (invoice.status === "paid") continue;
      const dueDate = parseDateAtLocalMidnight(invoice.dueDate);
      if (!dueDate) {
        invalidOverdueDateCount += 1;
        continue;
      }
      if (dueDate >= today) continue;
      const daysOverdue = Math.floor(
        (today.getTime() - dueDate.getTime()) / (1000 * 60 * 60 * 24)
      );
      allOverdueInvoices.push({
        ...invoice,
        daysOverdue,
        dueDateLabel: dueDate.toLocaleDateString(),
        dueDateMs: dueDate.getTime(),
      });
    }

    allOverdueInvoices.sort((a, b) => a.dueDateMs - b.dueDateMs);

    const overdueTotal = allOverdueInvoices.reduce((sum, inv) => sum + inv.total, 0);

    return {
      lowStockCount: lowStock.length,
      unbilledCount: visibleUnbilledLines.length,
      hasStockOnHand,
      propertyCount: visibleProperties.length,
      runningLow,
      waitingClients: waitingClients.slice(0, MAX_WAITING_CLIENTS),
      waitingClientsHidden: Math.max(0, waitingClients.length - MAX_WAITING_CLIENTS),
      overdueInvoices: allOverdueInvoices.slice(0, MAX_OVERDUE_INVOICES),
      overdueTotal,
      overdueCount: allOverdueInvoices.length,
      invalidOverdueDateCount,
    };
  }, [lowStock, visibleUnbilledLines, skus, visibleInvoices, visibleProperties]);

  const showOnboarding =
    statsLoaded &&
    propertiesLoaded &&
    !propertiesError &&
    !stats.hasStockOnHand &&
    stats.propertyCount === 0;

  if ((!statsLoaded && !statsError) || !propertiesLoaded || invoicesLoading) {
    return (
      <div className="home-page">
        <SectionHeader title="Dashboard" />
        <div className="stats-grid" aria-busy="true" aria-label="Loading dashboard">
          <div className="skeleton skeleton-block" />
          <div className="skeleton skeleton-block" />
          <div className="skeleton skeleton-block" />
        </div>
        <div className="charts-row">
          <div className="chart-panel">
            <div className="skeleton skeleton-line medium" />
            <div className="skeleton skeleton-block" style={{ height: 180 }} />
          </div>
          <div className="chart-panel">
            <div className="skeleton skeleton-line medium" />
            <div className="skeleton skeleton-line" />
            <div className="skeleton skeleton-line short" />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="home-page">
      <SectionHeader
        title="Dashboard"
      />

      {propertiesError && (
        <EmptyState
          title="Couldn't load properties"
          body={propertiesError}
          error
          primaryLabel="Retry properties"
          onPrimary={() => void refreshProperties()}
        />
      )}

      {showOnboarding && (
        <section className="onboarding-checklist" aria-label="Getting started">
          <h3>Get started</h3>
          <ol>
            <li>
              <Link to="/properties">Add property</Link>
            </li>
            <li>
              <Link to="/stock">Add storage location</Link>
            </li>
            <li>
              <Link to="/stock?receive=1">Receive stock</Link>
            </li>
            <li>
              <Link to="/clients">Add client</Link>
            </li>
          </ol>
        </section>
      )}

      {statsError ? (
        <EmptyState
          title="Couldn't load dashboard data"
          body={statsError}
          error
          primaryLabel="Retry dashboard data"
          onPrimary={() => void loadDashboardStats()}
        />
      ) : (
        <div className="stats-grid">
          <button
            type="button"
            className="stat-card warning clickable-stat-card"
            onClick={() => navigate("/stock")}
            aria-label={`View ${stats.lowStockCount} items running low`}
          >
            <div className="stat-icon"><Icon name="warning" size={26} /></div>
            <div className="stat-content">
              <div className="stat-value">{stats.lowStockCount}</div>
              <div className="stat-label">Items running low</div>
            </div>
          </button>
          {canSeeBilling ? (
            <button
              type="button"
              className="stat-card clickable-stat-card"
              onClick={() => navigate("/billing")}
              aria-label={`View ${stats.unbilledCount} items not yet invoiced`}
            >
              <div className="stat-icon"><Icon name="billing" size={26} /></div>
              <div className="stat-content">
                <div className="stat-value">{stats.unbilledCount}</div>
                <div className="stat-label">Not yet invoiced</div>
              </div>
            </button>
          ) : null}
          {!stats.hasStockOnHand && canManageStock && (
            <button
              type="button"
              className="stat-card danger clickable-stat-card"
              onClick={() => navigate("/stock?receive=1")}
              aria-label="Receive stock because nothing is in stock yet"
            >
              <div className="stat-icon"><Icon name="stock" size={26} /></div>
              <div className="stat-content">
                <div className="stat-value">0</div>
                <div className="stat-label">Nothing in stock yet. Receive some</div>
              </div>
            </button>
          )}
        </div>
      )}

      <div className="charts-row">
        <div className="chart-panel home-low-stock-panel">
          <h3>Running low</h3>
          {statsError ? (
            <EmptyState
              title="Couldn't load low stock data"
              error
              primaryLabel="Retry dashboard data"
              onPrimary={() => void loadDashboardStats()}
            />
          ) : stats.runningLow.rows.length > 0 ? (
            <>
              <ul className="home-list" aria-label="Items running low">
                {stats.runningLow.rows.map((row) => (
                  <li key={row.id} className="home-list-row">
                    <div className="home-list-main">
                      <strong>{row.itemName}</strong>
                      <span className="home-list-sub">
                        {row.locationName}
                        {row.category ? ` · ${row.category}` : ""}
                      </span>
                      <span className="home-list-sub">
                        {row.isOut ? "Out of stock" : `${row.inStock} in stock`}
                        {row.packs ? ` (${row.packs})` : ""}
                        {` · Low-stock alert at ${row.alertAt}`}
                        {row.buy ? ` · Usually buy ${row.buy}` : ""}
                      </span>
                    </div>
                    {canManageStock ? (
                      <Link
                        className="home-list-action"
                        to={`/stock/${row.locationId}?receive=1`}
                        aria-label={`Receive ${row.itemName} at ${row.locationName}`}
                      >
                        Receive
                      </Link>
                    ) : null}
                  </li>
                ))}
              </ul>
              {stats.runningLow.hiddenCount > 0 && (
                <p className="home-list-more">
                  and {stats.runningLow.hiddenCount} more. <Link to="/stock">See all in Stock</Link>
                </p>
              )}
            </>
          ) : (
            <div className="empty-state">
              Nothing is running low.
              <p className="home-hint">
                To be warned, open an item in Stock, choose Edit item, and set its low-stock alert.
                The alert counts single items, so a pack of 24 counts as 24.
              </p>
            </div>
          )}
        </div>

        {canSeeBilling ? (
          <div className="chart-panel home-waiting-panel">
            <h3>Waiting to be invoiced</h3>
            {statsError ? (
              <EmptyState
                title="Couldn't load what's waiting to be invoiced"
                error
                primaryLabel="Retry dashboard data"
                onPrimary={() => void loadDashboardStats()}
              />
            ) : stats.waitingClients.length > 0 ? (
              <>
                <ul className="home-list" aria-label="Clients with charges waiting to be invoiced">
                  {stats.waitingClients.map((client) => (
                    <li key={client.key} className="home-list-row">
                      <div className="home-list-main">
                        <strong>{client.name}</strong>
                        <span className="home-list-sub">
                          {client.count} {client.count === 1 ? "charge" : "charges"} not yet invoiced
                        </span>
                      </div>
                      <span className="home-list-amount">{formatCurrency(client.net)}</span>
                    </li>
                  ))}
                </ul>
                {stats.waitingClientsHidden > 0 && (
                  <p className="home-list-more">and {stats.waitingClientsHidden} more clients.</p>
                )}
                <p className="home-list-more">
                  <Link to="/billing">Go to Billing to invoice</Link>
                </p>
              </>
            ) : (
              <div className="empty-state">Nothing is waiting to be invoiced.</div>
            )}
          </div>
        ) : null}
      </div>

      {canSeeBilling ? (
        <div className="charts-row">
          <div className="chart-panel">
            <h3>Overdue invoices</h3>
            {invoicesError ? (
              <EmptyState
                title="Couldn't load overdue invoices"
                body={invoicesError}
                error
                primaryLabel="Retry invoices"
                onPrimary={() => void refreshInvoices()}
              />
            ) : stats.overdueInvoices.length > 0 ? (
              <div className="overdue-invoices-section">
                <div className="overdue-summary">
                  <div className="overdue-stat">
                    <span className="overdue-label">Total overdue:</span>
                    <span className="overdue-amount">{formatCurrency(stats.overdueTotal)}</span>
                  </div>
                  <div className="overdue-stat">
                    <span className="overdue-label">Count:</span>
                    <span className="overdue-count">{stats.overdueCount}</span>
                  </div>
                </div>
                <div className="overdue-invoices-list">
                  <table className="inventory-table">
                    <thead>
                      <tr>
                        <th>Invoice #</th>
                        <th>Client</th>
                        <th>Due date</th>
                        <th>Amount</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {stats.overdueInvoices.map((invoice) => (
                        <tr key={invoice.id} className="overdue-row">
                          <td>#{invoice.invoiceNumber}</td>
                          <td>{invoice.clientName}</td>
                          <td>
                            {invoice.dueDateLabel}
                            <span className="days-overdue"> ({invoice.daysOverdue} days)</span>
                          </td>
                          <td className="amount-cell">{formatCurrency(invoice.total)}</td>
                          <td>
                            <span className="status-badge overdue-badge">
                              {invoice.status.toUpperCase()}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {stats.invalidOverdueDateCount > 0 && (
                  <p className="empty-state">
                    {stats.invalidOverdueDateCount} invoice
                    {stats.invalidOverdueDateCount === 1 ? "" : "s"} with invalid due date
                    {stats.invalidOverdueDateCount === 1 ? " was" : " were"} skipped.
                  </p>
                )}
              </div>
            ) : (
              <div className="empty-state">
                No overdue invoices
                {stats.invalidOverdueDateCount > 0 && (
                  <>
                    {" "}
                    {stats.invalidOverdueDateCount} invoice
                    {stats.invalidOverdueDateCount === 1 ? "" : "s"} with invalid due date
                    {stats.invalidOverdueDateCount === 1 ? " was" : " were"} skipped.
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
};
