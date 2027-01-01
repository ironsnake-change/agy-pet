# UI Automation is optional. Only inspect the selected app's own window.
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
function Find-Controls($root, $type) {
  $filter = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, $type)
  $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $filter)
}
function Conversation-Id($element) {
  $value = [string]$element.GetCurrentPropertyValue([System.Windows.Automation.ValuePattern]::ValueProperty)
  if ($value -match '^https?://(?:localhost|127\.0\.0\.1):[0-9]+/c/([a-f0-9-]{36})(?:[?#/]|$)') { return $Matches[1] }
}
function Active-Conversation($root) {
  foreach ($doc in (Find-Controls $root ([System.Windows.Automation.ControlType]::Document))) {
    if (!$doc.Current.IsOffscreen) {
      $cid = Conversation-Id $doc
      if ($cid) { return $cid }
    }
  }
}
function Select-Conversation($h, $cid, $label) {
  if (!$cid -or [AgyWin32Helper]::GetForegroundWindow() -ne $h) { return $false }
  $root = [System.Windows.Automation.AutomationElement]::FromHandle($h)
  if ((Active-Conversation $root) -eq $cid) { return $true }
  $link = Find-Controls $root ([System.Windows.Automation.ControlType]::Hyperlink) |
    Where-Object { (Conversation-Id $_) -eq $cid } | Select-Object -First 1
  if (!$link -and $label) {
    # A running conversation can be absent from the collapsed sidebar. Never use a partial title.
    $pattern = '^' + [regex]::Escape($label) + '(?:\d+ 子任务)?\d+ 步$'
    $items = @(Find-Controls $root ([System.Windows.Automation.ControlType]::ListItem) |
      Where-Object { $_.Current.ClassName -eq 'pt-run-item' -and $_.Current.Name -cmatch $pattern })
    if ($items.Count -eq 1) { $link = $items[0] }
  }
  if (!$link -or [AgyWin32Helper]::GetForegroundWindow() -ne $h) { return $false }
  $link.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
  for ($i=0; $i -lt 10; $i++) {
    Start-Sleep -Milliseconds 80
    if ([AgyWin32Helper]::GetForegroundWindow() -ne $h) { return $false }
    if ((Active-Conversation $root) -eq $cid) { return $true }
  }
  return $false
}
