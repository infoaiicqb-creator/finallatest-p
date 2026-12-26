# AIICQB Authorized Native Display Monitoring Agent (Windows & macOS)

Browsers cannot reliably inspect physical HDMI/DisplayPort/USB-C connectors or mirror/duplicated topologies at the OS hardware level. This lightweight authorized native agent uses OS display APIs (`WmiMonitorConnectionParams` + `System.Windows.Forms.Screen` on Windows, `system_profiler SPDisplaysDataType` on macOS) and exposes an authenticated loopback bridge on `http://127.0.0.1:47891/displays`.

## Running Locally (Windows / macOS)

```bash
node agent/aiicqb-display-agent/aiicqb-display-agent.mjs
```

### Optional Direct Firestore Telemetry Push
Set environment variables if running standalone with an active exam token:

```bash
AIICQB_API_URL=https://www.aiicqb.org
AIICQB_SESSION_TOKEN=<candidate_jwt>
AIICQB_ATTEMPT_ID=<attempt_id>
node agent/aiicqb-display-agent/aiicqb-display-agent.mjs
```
