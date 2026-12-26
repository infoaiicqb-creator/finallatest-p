import http from 'node:http';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const PORT = Number(process.env.AIICQB_DISPLAY_AGENT_PORT || 47891);
const HOST = '127.0.0.1';

/**
 * Decode IEEE / WMI DxgkVideoOutputTechnology values exposed by Windows drivers.
 */
function decodeWindowsConnector(codeRaw) {
  const code = Number(codeRaw);
  switch (code) {
    case 5:
      return { connectionType: 'HDMI', isInternal: false };
    case 10:
      return { connectionType: 'DisplayPort (External)', isInternal: false };
    case 11:
      return { connectionType: 'DisplayPort (Embedded eDP)', isInternal: true };
    case 4:
      return { connectionType: 'DVI', isInternal: false };
    case 0:
      return { connectionType: 'VGA / HD15', isInternal: false };
    case 6:
      return { connectionType: 'LVDS (Internal)', isInternal: true };
    case 15:
      return { connectionType: 'Miracast / Wireless Display', isInternal: false };
    case -2147483648:
      return { connectionType: 'Internal Panel', isInternal: true };
    default:
      return { connectionType: `OS Video Output (${codeRaw})`, isInternal: null };
  }
}

async function queryWindowsDisplays() {
  const psScript = `
    $ErrorActionPreference = 'SilentlyContinue'
    Add-Type -AssemblyName System.Windows.Forms
    $screens = [System.Windows.Forms.Screen]::AllScreens | ForEach-Object {
      [PSCustomObject]@{
        DeviceName = $_.DeviceName
        Primary = $_.Primary
        Width = $_.Bounds.Width
        Height = $_.Bounds.Height
        X = $_.Bounds.X
        Y = $_.Bounds.Y
      }
    }
    $conn = Get-CimInstance -Namespace root\\wmi -ClassName WmiMonitorConnectionParams | Where-Object { $_.Active -eq $true } | ForEach-Object {
      [PSCustomObject]@{
        InstanceName = $_.InstanceName
        VideoOutputTechnology = $_.VideoOutputTechnology
        Active = $_.Active
      }
    }
    [PSCustomObject]@{
      screens = @($screens)
      connections = @($conn)
    } | ConvertTo-Json -Depth 4
  `;
  const { stdout } = await execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', psScript],
    { timeout: 6000 }
  );
  const parsed = JSON.parse(stdout || '{}');
  const screens = Array.isArray(parsed.screens) ? parsed.screens : parsed.screens ? [parsed.screens] : [];
  const connections = Array.isArray(parsed.connections)
    ? parsed.connections
    : parsed.connections
      ? [parsed.connections]
      : [];

  const displays = [];
  const hdmiOutputs = [];

  connections.forEach((c, idx) => {
    const info = decodeWindowsConnector(c.VideoOutputTechnology);
    const scr = screens[idx] || {};
    const label = `${info.connectionType}${scr.DeviceName ? ` (${scr.DeviceName})` : ''}`;
    if (info.connectionType.toUpperCase().includes('HDMI')) {
      hdmiOutputs.push(label);
    }
    displays.push({
      id: `win_conn_${idx}`,
      name: label,
      width: Number(scr.Width || 0),
      height: Number(scr.Height || 0),
      isPrimary: Boolean(scr.Primary),
      isInternal: info.isInternal,
      connectionType: info.connectionType,
    });
  });

  // Ensure screens without WMI entries are still accounted for
  if (screens.length > displays.length) {
    for (let i = displays.length; i < screens.length; i++) {
      const scr = screens[i];
      displays.push({
        id: `win_scr_${i}`,
        name: scr.DeviceName || `Display ${i + 1}`,
        width: Number(scr.Width || 0),
        height: Number(scr.Height || 0),
        isPrimary: Boolean(scr.Primary),
        isInternal: null,
        connectionType: 'Active Windows Display',
      });
    }
  }

  const count = Math.max(screens.length, displays.length, 1);
  let displayConfiguration = 'single';
  if (screens.length > 1) {
    const sameBounds = screens.every(
      (s) => s.X === screens[0].X && s.Y === screens[0].Y && s.Width === screens[0].Width && s.Height === screens[0].Height
    );
    displayConfiguration = sameBounds ? 'duplicated' : 'extended';
  } else if (connections.length > 1 && screens.length === 1) {
    displayConfiguration = 'duplicated';
  }

  return {
    platform: 'Windows',
    connectedDisplaysCount: count,
    displayConfiguration,
    hdmiOutputs,
    displays,
  };
}

async function queryMacDisplays() {
  const { stdout } = await execFileAsync('system_profiler', ['SPDisplaysDataType', '-json'], {
    timeout: 6000,
  });
  const parsed = JSON.parse(stdout || '{}');
  const gpus = Array.isArray(parsed.SPDisplaysDataType) ? parsed.SPDisplaysDataType : [];
  const displays = [];
  const hdmiOutputs = [];
  let hasMirror = false;

  for (const gpu of gpus) {
    const ndrvs = Array.isArray(gpu.spdisplays_ndrvs) ? gpu.spdisplays_ndrvs : [];
    for (const d of ndrvs) {
      const connRaw = String(d.spdisplays_connection_type || d._spdisplays_connection_type || '');
      const isInternal = /internal|built-in/i.test(connRaw) || d.spdisplays_builtin === 'spdisplays_yes';
      const connectionType = connRaw || (isInternal ? 'Built-in Retina Display' : 'External Display');
      const name = d._name || connectionType;
      const mirror = String(d.spdisplays_mirror || '').toLowerCase() === 'spdisplays_on';
      if (mirror) hasMirror = true;
      if (/hdmi/i.test(connectionType) || /hdmi/i.test(name)) {
        hdmiOutputs.push(`${name} (${connectionType})`);
      }
      displays.push({
        id: `mac_disp_${displays.length}`,
        name,
        width: 0,
        height: 0,
        isPrimary: String(d.spdisplays_main || '') === 'spdisplays_yes',
        isInternal,
        connectionType,
      });
    }
  }

  const count = Math.max(displays.length, 1);
  const displayConfiguration = count > 1 ? (hasMirror ? 'duplicated' : 'extended') : 'single';

  return {
    platform: 'macOS',
    connectedDisplaysCount: count,
    displayConfiguration,
    hdmiOutputs,
    displays,
  };
}

async function readOsDisplaySnapshot() {
  const plat = os.platform();
  if (plat === 'win32') return await queryWindowsDisplays();
  if (plat === 'darwin') return await queryMacDisplays();
  return {
    platform: plat,
    connectedDisplaysCount: 1,
    displayConfiguration: 'single',
    hdmiOutputs: [],
    displays: [],
  };
}

let lastSnapshotJson = '';

async function pushTelemetryIfConfigured(snapshot) {
  const apiUrl = process.env.AIICQB_API_URL;
  const sessionToken = process.env.AIICQB_SESSION_TOKEN;
  if (!apiUrl || !sessionToken) return;

  const currentJson = JSON.stringify({
    c: snapshot.connectedDisplaysCount,
    cfg: snapshot.displayConfiguration,
    h: snapshot.hdmiOutputs,
  });
  if (currentJson === lastSnapshotJson) return;
  lastSnapshotJson = currentJson;

  try {
    await fetch(`${apiUrl.replace(/\/$/, '')}/api/exams/proctoring/display-agent/report`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${sessionToken}`,
      },
      body: JSON.stringify({
        attemptId: process.env.AIICQB_ATTEMPT_ID || null,
        scheduleId: process.env.AIICQB_SCHEDULE_ID || null,
        examinationId: process.env.AIICQB_EXAMINATION_ID || null,
        ...snapshot,
        eventType: snapshot.connectedDisplaysCount > 1 ? 'Display Connected' : 'Agent Heartbeat',
        timestamp: new Date().toISOString(),
      }),
    });
  } catch (err) {
    console.warn('[AIICQB Display Agent] Telemetry push notice:', err?.message || err);
  }
}

const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  if (req.method === 'GET' && req.url?.startsWith('/displays')) {
    try {
      const snapshot = await readOsDisplaySnapshot();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          success: true,
          agentVersion: '1.0.0',
          checkedAt: new Date().toISOString(),
          ...snapshot,
        })
      );
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, message: err?.message || 'OS query error' }));
    }
    return;
  }

  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ success: false, message: 'Not found' }));
});

server.listen(PORT, HOST, () => {
  console.log(`AIICQB Native Display Monitoring Agent listening on http://${HOST}:${PORT}/displays (${os.platform()})`);
});

setInterval(async () => {
  try {
    const snap = await readOsDisplaySnapshot();
    await pushTelemetryIfConfigured(snap);
  } catch (_) {}
}, 4000);
