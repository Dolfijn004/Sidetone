param(
  [Parameter(Mandatory = $true)][int]$RootPid,
  [int]$IntervalMs = 250
)
# Print one line per sample with the summed memory of the app's Electron process tree:
# elapsed_ms, working_set_bytes, private_bytes, renderer_working_set_bytes
$sw = [System.Diagnostics.Stopwatch]::StartNew()
while ($true) {
  $root = Get-Process -Id $RootPid -ErrorAction SilentlyContinue
  if (-not $root) { break }
  $procs = @(Get-CimInstance Win32_Process -Filter "Name='electron.exe'" -ErrorAction SilentlyContinue)
  $children = @{}
  foreach ($p in $procs) {
    $parent = [int]$p.ParentProcessId
    if (-not $children.ContainsKey($parent)) { $children[$parent] = New-Object System.Collections.ArrayList }
    [void]$children[$parent].Add($p)
  }
  $ws = [long]0
  $priv = [long]0
  $rendererWs = [long]0
  $queue = New-Object System.Collections.Queue
  $queue.Enqueue($RootPid)
  $seen = @{}
  while ($queue.Count -gt 0) {
    $procId = [int]$queue.Dequeue()
    if ($seen.ContainsKey($procId)) { continue }
    $seen[$procId] = $true
    $p = Get-Process -Id $procId -ErrorAction SilentlyContinue
    if ($p) {
      $working = [long]$p.WorkingSet64
      $ws += $working
      $priv += [long]$p.PrivateMemorySize64
      $cmd = ($procs | Where-Object { $_.ProcessId -eq $procId } | Select-Object -First 1).CommandLine
      if ($cmd -and $cmd -match '--type=renderer') { $rendererWs += $working }
    }
    if ($children.ContainsKey($procId)) {
      foreach ($c in $children[$procId]) { $queue.Enqueue([int]$c.ProcessId) }
    }
  }
  Write-Output ("{0},{1},{2},{3}" -f $sw.ElapsedMilliseconds, $ws, $priv, $rendererWs)
  Start-Sleep -Milliseconds $IntervalMs
}
