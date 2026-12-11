/**
 * Keep prices, costs and charges out of API responses for roles that can't see money
 * (Housekeeper, see roles.js). Done in one place, on every response, so a new endpoint that
 * returns one of the listed fields is covered without remembering to filter it.
 *
 * If the role can't be looked up, money is left out (fail closed).
 */

import { MONEY_KEYS, can } from "../roles.js";

/** Copy of `value` without any MONEY_KEYS, at any depth. Dates and other non-plain values pass through. */
export function stripMoney(value) {
  if (Array.isArray(value)) return value.map(stripMoney);
  if (value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    const out = {};
    for (const [key, inner] of Object.entries(value)) {
      if (MONEY_KEYS.has(key)) continue;
      out[key] = stripMoney(inner);
    }
    return out;
  }
  return value;
}

/**
 * @param {{ loadCurrentUser: (req: object) => Promise<object|null> }} deps
 */
export function createHideMoney({ loadCurrentUser }) {
  return function hideMoney(req, res, next) {
    const sendJson = res.json.bind(res);
    res.json = function jsonWithoutMoney(body) {
      // Not signed in (or a route that doesn't authenticate): nothing role-specific to hide.
      if (!req.user?.id) return sendJson(body);
      const lookup = req.currentUser ? Promise.resolve(req.currentUser) : loadCurrentUser(req);
      lookup
        .then((user) => sendJson(user && can(user, "canSeeMoney") ? body : stripMoney(body)))
        .catch(() => sendJson(stripMoney(body)));
      return res;
    };
    next();
  };
}
