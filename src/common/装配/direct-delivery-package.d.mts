export const directDeliverySources: readonly string[];
export const retiredWorkflowSdk: '@dapr/dapr';

interface InspectedDirectDeliveryPackage {
  runtimeAssetsAbsent: true;
  workflowSdkAbsent: true;
  workflowPresetsAbsent: true;
  sourceSha256: Record<string, string>;
}

export function inspectDirectDeliveryPackage(resources: string, archiveRoot?: string): Promise<InspectedDirectDeliveryPackage>;

export function probePackagedClaude(input: { resources: string; scratch: string; env: Record<string, string> }): Promise<{
  packageName: string; packageVersion: string; cliVersion: string;
}>;

export function probeDirectDeliveryPackage(input: { resources: string; executable: string;
  scratch: string; env: Record<string, string> }): Promise<InspectedDirectDeliveryPackage & {
    runtime: { desktopInterfaceLoaded: true; sqliteReady: true; bundledSyntaxCheck: true; preloadDirectOnly: true; claudeSdkInitialized: true };
  }>;
