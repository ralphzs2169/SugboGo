import { createContext, useContext } from "react";

export const TransitPublicationContext = createContext(null);

export function useTransitPublication() {
  return useContext(TransitPublicationContext);
}
