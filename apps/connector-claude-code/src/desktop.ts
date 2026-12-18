import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { OfficeConnector, type ConnectorOptions } from "@agent-office/connector-sdk";

// Probe only control roles and labels. Neither script reads control values,
// conversation text, window titles, or credentials. Only the state leaves it.
const macProbe = String.raw`
const app = Application("System Events").applicationProcesses.whose({ bundleIdentifier: "com.anthropic.claudefordesktop" });
let state = "away";
for (const process of app()) {
  for (const window of process.windows()) {
    let chat = false, stop = false, visited = 0;
    const inspect = (node, depth) => {
      if (++visited > 1200 || depth > 32 || (chat && stop)) return;
      const role = node.role();
      if (["AXButton", "AXRadioButton", "AXTab", "AXLink"].includes(role)) {
        const is = pattern => [() => node.name(), () => node.description()].some(read => {
          try { return pattern.test(read()); } catch (_) { return false; }
        });
        chat = chat || is(/^new chat$/i);
        stop = stop || is(/^stop( generating| response| streaming)?$/i);
      }
      // Avoid descending into the contents of text and input controls.
      if (!["AXStaticText", "AXTextArea", "AXTextField"].includes(role)) {
        for (const child of node.uiElements()) {
          if (visited > 1200 || (chat && stop)) break;
          inspect(child, depth + 1);
        }
      }
    };
    inspect(window, 0);
    if (chat && stop) { state = "working"; break; }
    if (chat) state = "idle";
  }
  if (state === "working") break;
}
state;
`;

const windowsProbe = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$state = 'away'
$root = [Windows.Automation.AutomationElement]::RootElement
$scope = [Windows.Automation.TreeScope]::Descendants
$property = [Windows.Automation.AutomationElement]::ControlTypeProperty
$buttons = [Windows.Automation.PropertyCondition]::new($property, [Windows.Automation.ControlType]::Button)
$links = [Windows.Automation.PropertyCondition]::new($property, [Windows.Automation.ControlType]::Hyperlink)
$condition = [Windows.Automation.OrCondition]::new($buttons, $links)
foreach ($process in (Get-Process -Name Claude -ErrorAction SilentlyContinue)) {
  if (!$process.MainWindowHandle) { continue }
  $window = [Windows.Automation.AutomationElement]::FromHandle($process.MainWindowHandle)
  $chat = $false
  $stop = $false
  foreach ($control in $window.FindAll($scope, $condition)) {
    if ($control.Current.IsOffscreen) { continue }
    $name = $control.Current.Name
    if ($name -match '^new chat$') { $chat = $true }
    if ($name -match '^stop( generating| response| streaming)?$') { $stop = $true }
    if ($chat -and $stop) { break }
  }
  if ($chat -and $stop) { $state = 'working'; break }
  if ($chat) { $state = 'idle' }
}
[Console]::WriteLine($state)
`;

const run = promisify(execFile);
const agent = "desktop-chat";
type State = "away" | "idle" | "working";

export function startDesktop(options: ConnectorOptions & { team: string }, log: (message: string) => void) {
  const command = process.platform === "darwin" ? "/usr/bin/osascript" : "powershell.exe";
  const args = process.platform === "darwin" ? ["-l", "JavaScript", "-e", macProbe] :
    ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(windowsProbe, "utf16le").toString("base64")];
  if (process.platform !== "darwin" && process.platform !== "win32") {
    log("Desktop Chat monitoring is available on macOS and Windows.");
    return;
  }

  let state: State = "away";
  let stopped = false;
  let missed = 0;
  let reported = false;
  let timer: ReturnType<typeof setTimeout>;
  const office = new OfficeConnector({
    ...options,
    onError: (error) => log("Desktop Chat: " + error.message),
    onReconnect: () => publish(state, true),
  }).start();

  function publish(next: State, force = false) {
    if (next === state && !force) return;
    if (next === "away") {
      if (state !== "away") office.bye(agent);
    } else {
      if (state === "away" || force) office.hello(agent, { name: "Claude Chat", role: "Claude Desktop Chat", team: options.team });
      if (next === "working") office.working(agent, undefined, { activity: "Replying in Claude Chat" });
      else office.idle(agent);
    }
    state = next;
  }

  async function poll() {
    try {
      const { stdout } = await run(command, args, { timeout: 5000, windowsHide: true });
      if (stopped) return;
      const next = stdout.trim();
      if (next !== "away" && next !== "idle" && next !== "working") throw new Error("Unexpected probe result");
      reported = false;
      missed = next === "away" ? missed + 1 : 0;
      if (next !== "away" || missed >= 3) publish(next);
    } catch {
      if (stopped) return;
      if (!reported) {
        log(process.platform === "darwin"
          ? "Desktop Chat could not read Claude. Check macOS Accessibility and System Events Automation permissions."
          : "Desktop Chat could not read Claude. Run the connector in the same Windows desktop session as Claude.");
        reported = true;
      }
      if (++missed >= 3) publish("away");
    }
    timer = setTimeout(poll, 2000);
  }

  log("Watching Claude Desktop Chat controls as " + options.source);
  void poll();
  return async () => {
    stopped = true;
    clearTimeout(timer);
    office.stop();
    publish("away");
    await office.flush();
  };
}
