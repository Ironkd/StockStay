import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import type {
  Client,
  PropertyFormValues,
  PropertySupplyItem,
  Replenishment,
  StockLocation,
  SupplyItem,
  UnbilledLine,
} from "../types";
import { useProperties } from "../hooks/useProperties";
import { useToast } from "../contexts/useToast";
import { PropertyForm } from "../components/PropertyForm";
import { ReplenishModal } from "../components/ReplenishModal";
import { ReturnStockModal } from "../components/ReturnStockModal";
import { TransferStockModal } from "../components/TransferStockModal";
import { UsualItemsPanel } from "../components/property/UsualItemsPanel";
import { clientsApi } from "../services/clientsApi";
import { stockLocationsApi } from "../services/stockLocationsApi";
import { replenishmentApi } from "../services/replenishmentApi";
import { supplyItemsApi } from "../services/catalogueApi";
import { propertySupplyItemsApi } from "../services/propertySupplyItemsApi";
import { formatCurrency, formatPercent, formatQty } from "../utils/format";
import { unitWord } from "../utils/units";
import { useAuth } from "../contexts/useAuth";
import { usePermissions } from "../hooks/usePermissions";
import {
  ActionMenu,
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  FormField,
  Icon,
  Modal,
  SectionHeader,
  Tabs,
} from "../components/ui";

type TabKey = "overview" | "settings";

export const PropertyDetailPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user, canWrite } = useAuth();
  const {
    properties,
    isLoaded: propertiesLoaded,
    updateProperty,
    setPropertyArchived,
    getPropertyById,
    refresh: refreshProperties,
  } = useProperties();

  const tab: TabKey = searchParams.get("tab") === "settings" ? "settings" : "overview";
  const setTab = useCallback(
    (next: TabKey) => {
      const params = new URLSearchParams(searchParams);
      if (next === "overview") params.delete("tab");
      else params.set("tab", next);
      setSearchParams(params, { replace: true });
    },
    [searchParams, setSearchParams]
  );

  const [clients, setClients] = useState<Client[]>([]);
  const [stockLocations, setStockLocations] = useState<StockLocation[]>([]);
  const [recentMoves, setRecentMoves] = useState<Replenishment[]>([]);
  const [unbilledLines, setUnbilledLines] = useState<UnbilledLine[]>([]);
  const [usualItems, setUsualItems] = useState<PropertySupplyItem[]>([]);
  const [allSupplyItems, setAllSupplyItems] = useState<SupplyItem[]>([]);

  const [showEditModal, setShowEditModal] = useState(false);
  const [showLinkModal, setShowLinkModal] = useState(false);
  const [linkLocationId, setLinkLocationId] = useState("");
  const [linkBusy, setLinkBusy] = useState(false);
  const [linkError, setLinkError] = useState("");
  const [unlinkTarget, setUnlinkTarget] = useState<StockLocation | null>(null);
  const [unlinkBusy, setUnlinkBusy] = useState(false);

  const [showReplenishModal, setShowReplenishModal] = useState(false);
  const [showReturnModal, setShowReturnModal] = useState(false);
  const [showTransferModal, setShowTransferModal] = useState(false);
  const [showArchiveConfirm, setShowArchiveConfirm] = useState(false);
  const [archiveBusy, setArchiveBusy] = useState(false);

  const property = getPropertyById(id);
  const isArchived = Boolean(property?.archivedAt);
  const canManageProperty = canWrite && !isArchived;
  const { canManageProperties, canSeeBilling } = usePermissions();
  const canManagePropertySettings = canWrite && canManageProperties;
  // Connecting locations and choosing usual items is property setup (not just sending stock).
  const canEditPropertySetup = canManagePropertySettings && !isArchived;

  const canAccessProperty = useMemo(() => {
    if (!property || !user) return false;
    if (user.teamRole === "owner") return true;
    if (!user.allowedPropertyIds || user.allowedPropertyIds.length === 0) return true;
    return user.allowedPropertyIds.includes(property.id);
  }, [property, user]);

  useEffect(() => {
    if (propertiesLoaded && property && !canAccessProperty) {
      navigate("/properties", { replace: true });
    }
  }, [propertiesLoaded, property, canAccessProperty, navigate]);

  const refreshAll = useCallback(async () => {
    if (!id) return;
    try {
      const [locs, reps, unbilled, usual] = await Promise.all([
        stockLocationsApi.getAll(),
        replenishmentApi.list({ limit: 200, propertyId: id }),
        // People who can't see charges (Housekeepers) don't ask for them.
        canSeeBilling ? replenishmentApi.listUnbilled() : Promise.resolve([] as UnbilledLine[]),
        propertySupplyItemsApi.listByProperty(id),
      ]);
      setStockLocations(locs);
      setRecentMoves(reps);
      setUnbilledLines(unbilled);
      setUsualItems(usual);
    } catch {
      setStockLocations([]);
      setRecentMoves([]);
      setUnbilledLines([]);
      setUsualItems([]);
    }
  }, [id, canSeeBilling]);

  useEffect(() => {
    clientsApi.getAll().then(setClients).catch(() => setClients([]));
    supplyItemsApi.getAll().then(setAllSupplyItems).catch(() => setAllSupplyItems([]));
    refreshAll();
  }, [id, refreshAll]);

  const unitCodeOf = useCallback(
    (supplyItemId?: string) => allSupplyItems.find((s) => s.id === supplyItemId)?.baseUnit?.code ?? "ea",
    [allSupplyItems]
  );

  const propertyMoves = useMemo(
    () => recentMoves.filter((r) => r.propertyId === id).slice(0, 15),
    [recentMoves, id]
  );
  const propertyUnbilled = useMemo(
    () => unbilledLines.filter((line) => line.property?.id === id),
    [unbilledLines, id]
  );

  const linkedLocations = useMemo(
    () => stockLocations.filter((loc) => (loc.properties || []).some((p) => p.propertyId === id)),
    [stockLocations, id]
  );
  const availableLocationsToLink = useMemo(
    () => stockLocations.filter((loc) => !linkedLocations.some((linked) => linked.id === loc.id)),
    [linkedLocations, stockLocations]
  );

  const propertyClient = useMemo(
    () => clients.find((client) => client.id === property?.clientId) ?? null,
    [clients, property?.clientId]
  );

  const unbilledTotals = useMemo(() => {
    let charges = 0;
    let credits = 0;
    for (const line of propertyUnbilled) {
      const amt = Number(line.billBackAmount) || 0;
      if (amt >= 0) charges += amt;
      else credits += amt;
    }
    return { charges, credits, net: charges + credits };
  }, [propertyUnbilled]);

  const handlePropertySubmit = async (values: PropertyFormValues) => {
    if (!property || isArchived) return;
    try {
      await updateProperty(property.id, values);
      setShowEditModal(false);
      await refreshProperties();
    } catch {
      // keep modal open; error already tracked in useProperties
    }
  };

  const handlePropertyArchive = async () => {
    if (!property) return;
    setArchiveBusy(true);
    try {
      await setPropertyArchived(property.id, !isArchived);
      setShowArchiveConfirm(false);
      toast.success(isArchived ? "Property restored" : "Property archived");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update property status");
    } finally {
      setArchiveBusy(false);
    }
  };

  const handleLinkLocation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!linkLocationId || !id || isArchived) {
      setLinkError("Choose a location to connect.");
      return;
    }
    setLinkBusy(true);
    setLinkError("");
    try {
      await stockLocationsApi.linkProperty(linkLocationId, id);
      setShowLinkModal(false);
      setLinkLocationId("");
      await refreshAll();
    } catch (err) {
      setLinkError(err instanceof Error ? err.message : "Couldn’t connect that location. Please try again.");
    } finally {
      setLinkBusy(false);
    }
  };

  const handleUnlink = async () => {
    if (!unlinkTarget || !id) return;
    setUnlinkBusy(true);
    try {
      await stockLocationsApi.unlinkProperty(unlinkTarget.id, id);
      toast.success(`Disconnected ${unlinkTarget.name}`);
      setUnlinkTarget(null);
      await refreshAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn’t disconnect that location. Please try again.");
    } finally {
      setUnlinkBusy(false);
    }
  };

  if (!propertiesLoaded) {
    return (
      <div className="inventory-page">
        <p>Loading…</p>
      </div>
    );
  }

  if (!property || !canAccessProperty) {
    return (
      <div className="inventory-page">
        <EmptyState
          title="Property not found"
          body={<Link to="/properties">Back to properties</Link>}
        />
      </div>
    );
  }

  const hasMarkup = property.markupPercentage != null && property.markupPercentage !== "";

  return (
    <div className="inventory-page">
      <ConfirmDialog
        open={showArchiveConfirm}
        title="Archive property"
        message={`Archive "${property.name}"? You’ll still be able to see its history and billing, but you won’t be able to change it or send it stock.`}
        confirmLabel="Archive"
        danger
        busy={archiveBusy}
        onConfirm={() => void handlePropertyArchive()}
        onCancel={() => {
          if (!archiveBusy) setShowArchiveConfirm(false);
        }}
      />
      <ConfirmDialog
        open={Boolean(unlinkTarget)}
        title="Disconnect location"
        message={
          unlinkTarget
            ? `Disconnect ${unlinkTarget.name} from ${property.name}? You won't be able to send stock to this property from there until you connect it again.`
            : ""
        }
        confirmLabel="Disconnect"
        danger
        busy={unlinkBusy}
        onConfirm={() => void handleUnlink()}
        onCancel={() => {
          if (!unlinkBusy) setUnlinkTarget(null);
        }}
      />

      <div className="property-page-back-link-row">
        <Link to="/properties" className="property-page-back-link">
          <Icon name="back" size={16} />
          All properties
        </Link>
      </div>

      <SectionHeader
        title={property.name}
        description={
          <>
            {property.location || "—"}
            <br />
            Client: {propertyClient?.name || <Badge tone="warning">No billing client</Badge>}
            {hasMarkup && (
              <span className="property-meta-muted"> · Markup for this property {formatPercent(property.markupPercentage)}</span>
            )}
          </>
        }
        actions={
          <div className="property-detail-manage">
            {isArchived ? <Badge>Archived</Badge> : null}
            {canManageProperty ? (
              <Button type="button" onClick={() => setShowReplenishModal(true)}>
                Send stock
              </Button>
            ) : null}
            <ActionMenu
              ariaLabel={`Manage ${property.name}`}
              items={[
                ...(canSeeBilling
                  ? [
                      {
                        label: "View on Billing",
                        onSelect: () => navigate(`/billing?propertyId=${property.id}`),
                      },
                    ]
                  : []),
                ...(canManageProperty
                  ? [
                      { label: "Return stock", onSelect: () => setShowReturnModal(true) },
                      { label: "Move to another property", onSelect: () => setShowTransferModal(true) },
                    ]
                  : []),
                { label: "Property settings", onSelect: () => setTab("settings") },
              ]}
            />
          </div>
        }
      />

      {isArchived ? (
        <div className="property-warning-banner">
          This property is archived. Its billing and stock history remain available, but you can’t make changes while it’s archived.
        </div>
      ) : !property.clientId && canManagePropertySettings ? (
        <div className="property-warning-banner">
          This property has no billing client. Add one in{" "}
          <button type="button" className="link-button" onClick={() => setTab("settings")}>
            Settings
          </button>{" "}
          before sending stock: charges can&apos;t be billed without a client.
        </div>
      ) : null}

      <Tabs
        items={[
          { key: "overview", label: "Overview" },
          { key: "settings", label: "Settings" },
        ]}
        active={tab}
        onChange={(key) => setTab(key as TabKey)}
      />

      {tab === "overview" ? (
        <>
          {canSeeBilling ? (
            <Card>
              <SectionHeader
                title={`Not yet invoiced (${propertyUnbilled.length})`}
                description="Charges are items sent here. Credits are items returned."
                compact
                actions={
                  <Link to={`/billing?propertyId=${property.id}`} className="property-inline-link">
                    View on Billing
                  </Link>
                }
              />
              {propertyUnbilled.length === 0 ? (
                <EmptyState
                  title="Nothing to bill yet"
                  body={canManageProperty ? "Stock you send to this property shows up here until it's invoiced." : undefined}
                  primaryLabel={canManageProperty ? "Send stock" : undefined}
                  onPrimary={canManageProperty ? () => setShowReplenishModal(true) : undefined}
                />
              ) : (
                <>
                  <p className="property-unbilled-summary">
                    Charges {formatCurrency(unbilledTotals.charges)} · Credits {formatCurrency(unbilledTotals.credits)} · Net{" "}
                    {formatCurrency(unbilledTotals.net)}
                  </p>
                  <div className="table-wrapper">
                    <table className="inventory-table">
                      <thead>
                        <tr>
                          <th>Type</th>
                          <th>Item</th>
                          <th>Quantity</th>
                          <th>Amount</th>
                          <th>Date</th>
                        </tr>
                      </thead>
                      <tbody>
                        {propertyUnbilled.map((line) => {
                          const qty = Number(line.baseQtyDeployed) || 0;
                          return (
                            <tr key={line.id}>
                              <td>{line.isCredit ? "Credit" : "Charge"}</td>
                              <td>{line.supplyItem?.name || line.sku?.name || "—"}</td>
                              <td>
                                {formatQty(qty)} {unitWord(unitCodeOf(line.supplyItemId), qty)}
                              </td>
                              <td
                                className={
                                  line.isCredit
                                    ? "property-unbilled-amount property-unbilled-amount-credit"
                                    : "property-unbilled-amount"
                                }
                              >
                                {formatCurrency(line.billBackAmount)}
                              </td>
                              <td>{new Date(line.createdAt).toLocaleDateString()}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </Card>
          ) : null}

          <Card>
            <SectionHeader title="Recent moves" compact />
            {propertyMoves.length === 0 ? (
              <EmptyState title="No recent moves" />
            ) : (
              <ul className="property-moves-list">
                {propertyMoves.map((r) => {
                  const isTransfer = !!r.transferGroupId;
                  const label = isTransfer
                    ? r.direction === "return"
                      ? "Moved out"
                      : "Moved in"
                    : r.direction === "return"
                      ? "Returned"
                      : "Sent";
                  const lines = r.lines || [];
                  const shown = lines.slice(0, 3).map((l) => {
                    const q = Number(l.baseQtyDeployed) || 0;
                    return `${l.supplyItem?.name || l.sku?.name || "Item"} ${formatQty(Math.abs(q))} ${unitWord(unitCodeOf(l.supplyItemId), Math.abs(q))}`;
                  });
                  const more = lines.length > 3 ? ` +${lines.length - 3} more` : "";
                  return (
                    <li key={r.id}>
                      <strong>{label}</strong> · {r.stockLocation?.name || "Location"}
                      {shown.length > 0 ? ` · ${shown.join(", ")}${more}` : ""} ·{" "}
                      {new Date(r.createdAt).toLocaleString()}
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </>
      ) : (
        <>
          <Card>
            <SectionHeader
              title="Details"
              compact
              actions={
                canManagePropertySettings && !isArchived ? (
                  <Button type="button" variant="secondary" size="sm" onClick={() => setShowEditModal(true)}>
                    Edit details
                  </Button>
                ) : null
              }
            />
            <dl className="property-details-list">
              <div>
                <dt>Name</dt>
                <dd>{property.name}</dd>
              </div>
              <div>
                <dt>Address</dt>
                <dd>{property.location || "—"}</dd>
              </div>
              <div>
                <dt>Billing client</dt>
                <dd>{propertyClient?.name || <Badge tone="warning">No billing client</Badge>}</dd>
              </div>
              {canSeeBilling ? (
                <div>
                  <dt>Markup for this property</dt>
                  <dd>{hasMarkup ? formatPercent(property.markupPercentage) : "Uses the client’s standard markup"}</dd>
                </div>
              ) : null}
            </dl>
          </Card>

          <Card>
            <SectionHeader
              title="Where this property’s supplies come from"
              description="Stock is sent to this property from these storage locations."
              compact
              actions={
                canEditPropertySetup ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setLinkLocationId("");
                      setLinkError("");
                      setShowLinkModal(true);
                    }}
                    disabled={availableLocationsToLink.length === 0}
                  >
                    Connect a location
                  </Button>
                ) : null
              }
            />
            {linkedLocations.length === 0 ? (
              <EmptyState
                title="No locations connected"
                body="Connect a storage location so you can send stock to this property."
              />
            ) : (
              <ul className="property-location-list">
                {linkedLocations.map((loc) => (
                  <li key={loc.id}>
                    <span>{loc.name}</span>
                    {canEditPropertySetup ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => setUnlinkTarget(loc)}
                        aria-label={`Disconnect ${loc.name}`}
                      >
                        Disconnect
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <UsualItemsPanel
            propertyId={property.id}
            propertyName={property.name}
            items={usualItems}
            allSupplyItems={allSupplyItems}
            otherProperties={properties.filter((p) => p.id !== property.id && !p.archivedAt)}
            canManage={canEditPropertySetup}
            onChanged={refreshAll}
          />

          {canManagePropertySettings ? (
            <Card>
              <SectionHeader
                title={isArchived ? "Restore property" : "Archive property"}
                description={
                  isArchived
                    ? "Restoring lets you send stock and change this property again."
                    : "Archived properties keep their billing history, but you can't change them or send them stock."
                }
                compact
                actions={
                  isArchived ? (
                    <Button type="button" variant="secondary" size="sm" onClick={() => void handlePropertyArchive()}>
                      Restore property
                    </Button>
                  ) : (
                    <Button type="button" variant="danger" size="sm" onClick={() => setShowArchiveConfirm(true)}>
                      Archive property
                    </Button>
                  )
                }
              />
            </Card>
          ) : null}
        </>
      )}

      <Modal
        open={showEditModal}
        onClose={() => setShowEditModal(false)}
        title="Edit property"
        maxWidth="720px"
      >
        <PropertyForm
          key={property.id}
          initialValues={property}
          clients={clients}
          stockLocations={stockLocations}
          onSubmit={handlePropertySubmit}
          onCancel={() => setShowEditModal(false)}
        />
      </Modal>

      <Modal
        open={showLinkModal}
        onClose={() => {
          if (!linkBusy) setShowLinkModal(false);
        }}
        title="Connect a location"
        maxWidth="420px"
        busy={linkBusy}
      >
        <form className="stacked-form" onSubmit={handleLinkLocation}>
          <FormField label="Storage location" required error={linkError || undefined}>
            {(inputProps) => (
              <select
                {...inputProps}
                value={linkLocationId}
                onChange={(e) => setLinkLocationId(e.target.value)}
                required
              >
                <option value="">Select…</option>
                {availableLocationsToLink.map((loc) => (
                  <option key={loc.id} value={loc.id}>
                    {loc.name}
                  </option>
                ))}
              </select>
            )}
          </FormField>
          <div className="form-actions">
            <Button type="button" variant="secondary" onClick={() => setShowLinkModal(false)} disabled={linkBusy}>
              Cancel
            </Button>
            <Button type="submit" disabled={linkBusy}>
              {linkBusy ? "Connecting…" : "Connect"}
            </Button>
          </div>
        </form>
      </Modal>

      {showReplenishModal && canManageProperty && (
        <ReplenishModal
          properties={properties.filter((row) => !row.archivedAt)}
          clients={clients}
          stockLocations={stockLocations}
          initialPropertyId={property.id}
          onClose={() => setShowReplenishModal(false)}
          onSuccess={refreshAll}
        />
      )}

      {showReturnModal && canManageProperty && (
        <ReturnStockModal
          propertyId={property.id}
          onClose={() => setShowReturnModal(false)}
          onSuccess={refreshAll}
        />
      )}
      {showTransferModal && canManageProperty && (
        <TransferStockModal
          properties={properties.filter((row) => !row.archivedAt)}
          clients={clients}
          stockLocations={stockLocations}
          initialFromPropertyId={property.id}
          onClose={() => setShowTransferModal(false)}
          onSuccess={refreshAll}
        />
      )}
    </div>
  );
};
