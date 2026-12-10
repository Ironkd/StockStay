import { useContext } from "react";
import { AuthContext } from "../contexts/authContextInstance";
import {
  normalizeCurrency,
  normalizeUnitSystem,
  type CurrencyCode,
  type UnitSystem,
} from "../utils/regional";

/** The signed-in team's measurement and currency choices (defaults: both / USD). */
export function useTeamSettings(): { unitSystem: UnitSystem; currency: CurrencyCode } {
  const user = useContext(AuthContext)?.user;
  return {
    unitSystem: normalizeUnitSystem(user?.unitSystem),
    currency: normalizeCurrency(user?.currency),
  };
}
