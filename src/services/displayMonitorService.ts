export interface DisplayInfoItem {
  id: string;
  label: string;
  width: number;
  height: number;
  isPrimary: boolean;
  isInternal: boolean | null;
  connectionType: string;
  source: 'browser_window_management' | 'browser_screen_api' | 'native_os_agent';
}

export interface DisplayEnvironmentSnapshot {
  connectedDisplaysCount: number;
  isExtendedDisplay: boolean;
  displayConfiguration: 'single' | 'extended' | 'duplicated' | 'multi-monitor';
  externalMonitorDetected: boolean;
  osAgentConnected: boolean;
  osAgentPlatform: string | null;
  hdmiOutputs: string[];
  displays: DisplayInfoItem[];
  capabilitiesNote: string;
  checkedAt: string;
}

const NATIVE_AGENT_URL = 'http://127.0.0.1:47891/displays';

/**
 * Queries the optional authorized native OS Display Agent running locally on Windows/macOS.
 * Returns null cleanly if the agent is not installed/running (browser-only HDMI detection is never claimed).
 */
export async function probeNativeDisplayAgent(): Promise<any | null> {
  try {
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => ctrl.abort(), 800);
    const resp = await fetch(NATIVE_AGENT_URL, {
      method: 'GET',
      signal: ctrl.signal,
      cache: 'no-store',
    });
    window.clearTimeout(timer);
    if (!resp.ok) return null;
    const data = await resp.json().catch(() => null);
    if (data && data.success) return data;
    return null;
  } catch {
    return null;
  }
}

/**
 * Inspects real display topology using supported browser APIs (screen.isExtended, getScreenDetails)
 * plus native OS Display Agent telemetry when running.
 */
export async function inspectDisplayEnvironment(options?: {
  requestPermission?: boolean;
}): Promise<{ snapshot: DisplayEnvironmentSnapshot; screenDetailsObj?: any }> {
  const checkedAt = new Date().toISOString();
  const browserIsExtended = Boolean((window.screen as any)?.isExtended);

  let displays: DisplayInfoItem[] = [];
  let connectedDisplaysCount = browserIsExtended ? 2 : 1;
  let displayConfiguration: DisplayEnvironmentSnapshot['displayConfiguration'] = browserIsExtended
    ? 'extended'
    : 'single';
  let screenDetailsObj: any = null;

  // 1. Browser Window Management API (Chrome/Edge multi-screen API)
  const canQueryScreenDetails = typeof (window as any).getScreenDetails === 'function';
  if (canQueryScreenDetails) {
    try {
      let granted = options?.requestPermission === true;
      if (!granted && navigator?.permissions?.query) {
        try {
          const perm = await navigator.permissions.query({ name: 'window-management' as any });
          granted = perm.state === 'granted';
        } catch {
          granted = false;
        }
      }
      if (granted) {
        screenDetailsObj = await (window as any).getScreenDetails();
        if (screenDetailsObj && Array.isArray(screenDetailsObj.screens) && screenDetailsObj.screens.length > 0) {
          connectedDisplaysCount = screenDetailsObj.screens.length;
          displays = screenDetailsObj.screens.map((sc: any, idx: number) => ({
            id: `win_scr_${idx}`,
            label: sc.label || `Display ${idx + 1}`,
            width: Number(sc.width || window.screen.width),
            height: Number(sc.height || window.screen.height),
            isPrimary: Boolean(sc.isPrimary),
            isInternal: typeof sc.isInternal === 'boolean' ? sc.isInternal : null,
            connectionType: sc.isInternal === true ? 'Built-in Display' : 'External Display Output',
            source: 'browser_window_management' as const,
          }));
          displayConfiguration =
            connectedDisplaysCount > 1
              ? 'extended'
              : browserIsExtended
                ? 'extended'
                : 'single';
        }
      }
    } catch {
      // Permission declined or unsupported in sandboxed context; fall back cleanly to window.screen
    }
  }

  if (displays.length === 0) {
    displays.push({
      id: 'browser_primary',
      label: browserIsExtended ? 'Primary Browser Display (Extended Workspace Active)' : 'Primary Browser Display',
      width: Number(window.screen.width || 0),
      height: Number(window.screen.height || 0),
      isPrimary: true,
      isInternal: null,
      connectionType: 'Browser Screen API',
      source: 'browser_screen_api',
    });
  }

  // 2. Native Windows/macOS Display Agent (authoritative OS-level HDMI / DisplayPort / Mirror detection)
  let osAgentConnected = false;
  let osAgentPlatform: string | null = null;
  let hdmiOutputs: string[] = [];

  const nativeData = await probeNativeDisplayAgent();
  if (nativeData) {
    osAgentConnected = true;
    osAgentPlatform = nativeData.platform || null;
    const osCount = Number(nativeData.connectedDisplaysCount || 1);
    connectedDisplaysCount = Math.max(connectedDisplaysCount, osCount);
    if (Array.isArray(nativeData.hdmiOutputs)) {
      hdmiOutputs = nativeData.hdmiOutputs;
    }
    if (nativeData.displayConfiguration) {
      displayConfiguration = nativeData.displayConfiguration;
    } else if (osCount > 1) {
      displayConfiguration = 'extended';
    }
    if (Array.isArray(nativeData.displays) && nativeData.displays.length > 0) {
      displays = nativeData.displays.map((d: any, idx: number) => ({
        id: d.id || `os_disp_${idx}`,
        label: d.name || d.label || `OS Display ${idx + 1}`,
        width: Number(d.width || 0),
        height: Number(d.height || 0),
        isPrimary: Boolean(d.isPrimary),
        isInternal: typeof d.isInternal === 'boolean' ? d.isInternal : null,
        connectionType: d.connectionType || 'Unknown OS Connector',
        source: 'native_os_agent' as const,
      }));
    }
  }

  const externalMonitorDetected =
    browserIsExtended ||
    connectedDisplaysCount > 1 ||
    hdmiOutputs.length > 0 ||
    displays.some((d) => d.isInternal === false);

  const capabilitiesNote = osAgentConnected
    ? `OS Display Agent Active (${osAgentPlatform}) — Hardware output connectors monitored.`
    : 'Browser display detection active (isExtended / Window Management API). Hardware HDMI connector detection requires the authorized Windows/macOS AIICQB Display Agent.';

  return {
    screenDetailsObj,
    snapshot: {
      connectedDisplaysCount,
      isExtendedDisplay: browserIsExtended || displayConfiguration === 'extended',
      displayConfiguration,
      externalMonitorDetected,
      osAgentConnected,
      osAgentPlatform,
      hdmiOutputs,
      displays,
      capabilitiesNote,
      checkedAt,
    },
  };
}
