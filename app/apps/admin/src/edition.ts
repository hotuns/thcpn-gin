import { adminMenu } from "./admin-menu";

export type AdminEdition = {
  readonly lite: boolean;
  readonly platformHomePath: "/atlas" | "/dashboard";
  readonly allowedNavKeys: ReadonlySet<string>;
  readonly showVendorDossier: boolean;
  readonly showClaimCredential: boolean;
  readonly showWorkspaceAssignment: boolean;
  readonly showLoginVisualSettings: boolean;
  readonly showCommercialOverview: boolean;
  readonly showBillingSettings: boolean;
};

export function createAdminEdition(lite: boolean): AdminEdition {
  const allowedNavKeys = new Set(adminMenu.flatMap(group =>
    group.items.filter(item => !lite || item.lite).map(item => item.key),
  ));
  if (!lite) {
    return {
      lite: false,
      platformHomePath: "/dashboard",
      allowedNavKeys,
      showVendorDossier: true,
      showClaimCredential: true,
      showWorkspaceAssignment: true,
      showLoginVisualSettings: true,
      showCommercialOverview: true,
      showBillingSettings: true,
    };
  }
  return {
    lite: true,
    platformHomePath: "/atlas",
    allowedNavKeys,
    showVendorDossier: false,
    showClaimCredential: false,
    showWorkspaceAssignment: false,
    showLoginVisualSettings: false,
    showCommercialOverview: false,
    showBillingSettings: false,
  };
}

export const adminEdition: AdminEdition = createAdminEdition(
  import.meta.env.VITE_LITE_MODE === "true",
);
