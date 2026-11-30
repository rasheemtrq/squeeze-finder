import type { ComponentType } from "react";
import { RouteModal } from "@/components/RouteModal";

/** A subpage as its intercepting route: the same page component, shown in the modal over the chart. */
export function asModal<P extends object>(Page: ComponentType<P>, { wide = false } = {}) {
  return function Intercepted(props: P) {
    return (
      <RouteModal wide={wide}>
        <Page {...props} />
      </RouteModal>
    );
  };
}
