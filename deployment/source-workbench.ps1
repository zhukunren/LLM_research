param(
    [ValidateSet('Open','Local','Online','Wait','Worker')][string]$Action = 'Open',
    [string]$RequestId
)

$ErrorActionPreference = 'Stop'
$utf8 = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = $utf8
$localData = [Environment]::GetFolderPath('LocalApplicationData')
$defaultRoot = Join-Path $localData 'LLMResearchWorkbench\SourceDeployment'
$root = [IO.Path]::GetFullPath($(if ($env:LLMR_SOURCE_DEPLOY_ROOT) { $env:LLMR_SOURCE_DEPLOY_ROOT } else { $defaultRoot }))
$workspace = Join-Path $root 'Workspace'
$selection = Join-Path $root 'selection.json'
$manifestPath = Join-Path $PSScriptRoot 'source-release.json'
$powershell = Join-Path $PSHOME 'powershell.exe'
$online = 'https://zjg.dwzq.top/'

function Write-Json($Data) { $Data | ConvertTo-Json -Depth 8 -Compress }

function Read-Selection {
    $value = $null
    if (Test-Path -LiteralPath $selection -PathType Leaf) {
        $stream = [IO.File]::Open($selection, 'Open', 'Read', [IO.FileShare]'ReadWrite, Delete')
        $reader = [IO.StreamReader]::new($stream, $utf8)
        try { $value = $reader.ReadToEnd() | ConvertFrom-Json } finally { $reader.Dispose() }
    }
    @{
        mode = if ($value.mode -eq 'local') { 'local' } else { 'online' }
        release = [string]$value.release
        pending = [string]$value.pending
        job = $value.job
    }
}

function Save-Selection($State) {
    $temporary = Join-Path $root "selection-$PID.tmp"
    [IO.File]::WriteAllText($temporary, (Write-Json $State), $utf8)
    if (Test-Path -LiteralPath $selection -PathType Leaf) {
        [IO.File]::Replace($temporary, $selection, [NullString]::Value)
    } else { [IO.File]::Move($temporary, $selection) }
}

function With-SelectionLock([scriptblock]$Block) {
    [IO.Directory]::CreateDirectory($root) | Out-Null
    $lockPath = Join-Path $root 'selection.lock'
    $deadline = [datetime]::UtcNow.AddSeconds(10)
    $handle = $null
    do {
        try { $handle = [IO.File]::Open($lockPath, 'OpenOrCreate', 'ReadWrite', 'None') }
        catch [IO.IOException] { Start-Sleep -Milliseconds 100 }
    } until ($handle -or [datetime]::UtcNow -ge $deadline)
    if (-not $handle) { throw '工作台正在保存切换状态，请稍后再试。' }
    try { & $Block } finally { $handle.Dispose() }
}

function Online-Result { @{ status = 'ready'; mode = 'online'; url = $online } }

function Test-Worker($Job) {
    if (-not $Job -or $Job.status -ne 'preparing' -or -not $Job.processId) { return $false }
    try {
        $process = Get-Process -Id $Job.processId -ErrorAction Stop
        $process.StartTime.ToUniversalTime().Ticks.ToString() -eq [string]$Job.started
    } catch { $false }
}

function Pending-Result($Job) {
    @{ status = 'preparing'; request_id = $Job.id; stage = $Job.stage }
}

function Failure-Result($Stage) {
    @{ status = 'failed'; stage = $Stage; message = '本地工作台暂未准备好。发送「本地部署」可以继续，发送「切回线上」可打开线上工作台。' }
}

function Release-Path([string]$Revision) {
    if ($Revision -cnotmatch '^[a-f0-9]{40}$') { throw '本地工作台版本信息无效。' }
    Join-Path (Join-Path $root 'releases') $Revision
}

function Test-Ready([string]$Revision) {
    if ($Revision -cnotmatch '^[a-f0-9]{40}$') { return $false }
    $path = Release-Path $Revision
    (Test-Path -LiteralPath (Join-Path $path '.workbench-ready') -PathType Leaf) -and
        (Test-Path -LiteralPath (Join-Path $path 'apps\web\dist\index.html') -PathType Leaf) -and
        (Test-Path -LiteralPath (Join-Path $path 'runtime\python\python.exe') -PathType Leaf) -and
        (Test-Path -LiteralPath (Join-Path $path 'runtime\python-deps\psutil\__init__.py') -PathType Leaf) -and
        (Test-Path -LiteralPath (Join-Path $path 'scripts\desktop_workbench.py') -PathType Leaf)
}

function Connect-Local([string]$Revision) {
    $release = Release-Path $Revision
    $python = Join-Path $release 'runtime\python\python.exe'
    $launcher = Join-Path $release 'scripts\desktop_workbench.py'
    $env:LLMR_DESKTOP_STATE_ROOT = $workspace
    $env:PYTHONPATH = Join-Path $release 'runtime\python-deps'
    [IO.Directory]::CreateDirectory((Join-Path $root 'logs')) | Out-Null
    $output = & $python -B -X utf8 $launcher connect 2>> (Join-Path $root 'logs\connect.log')
    if ($LASTEXITCODE -ne 0) { throw '本地服务未就绪。' }
    $connection = $output | ConvertFrom-Json
    if ($connection.url -notmatch '^http://127\.0\.0\.1:[1-9]\d{0,4}/$' -or
        $connection.mcp_url -notmatch '^http://127\.0\.0\.1:[1-9]\d{0,4}/mcp$') {
        throw '本地服务返回的地址无效。'
    }
    @{ status = 'ready'; mode = 'local'; url = $connection.url; mcp_url = $connection.mcp_url }
}

function Get-Manifest {
    $manifest = Get-Content -Encoding UTF8 -Raw -LiteralPath $manifestPath | ConvertFrom-Json
    if ($manifest.revision -cnotmatch '^[a-f0-9]{40}$') { throw '技能缺少有效的工作台版本信息。' }
    $manifest
}

function Get-LocalChoice {
    With-SelectionLock {
        $state = Read-Selection
        if (Test-Worker $state.job) {
            $state.pending = $state.job.id
            Save-Selection $state
            return (Pending-Result $state.job)
        }
        $revision = if (Test-Ready $state.release) { $state.release } else { (Get-Manifest).revision }
        $id = [guid]::NewGuid().ToString('N')
        $logDir = Join-Path $root 'logs'
        [IO.Directory]::CreateDirectory($logDir) | Out-Null
        $start = @('-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass',
            '-File', ('"' + $PSCommandPath + '"'), '-Action','Worker','-RequestId', $id)
        # Give deployment its own hidden process without holding the caller's output pipe open.
        $process = Start-Process -FilePath $powershell -ArgumentList $start -PassThru -WindowStyle Hidden
        $state.pending = $id
        $state.job = @{
            id = $id; revision = $revision; status = 'preparing'; stage = '准备本地工作台'
            processId = $process.Id; started = $process.StartTime.ToUniversalTime().Ticks.ToString()
            url = ''; mcp_url = ''
        }
        Save-Selection $state
        Pending-Result $state.job
    }
}

function Set-Stage([string]$Stage) {
    With-SelectionLock {
        $state = Read-Selection
        if ($state.job.id -ne $RequestId) { throw '本地准备任务已经替换。' }
        $state.job.stage = $Stage
        Save-Selection $state
    }
}

function Assert-InsideRoot([string]$Path) {
    $absolute = [IO.Path]::GetFullPath($Path)
    $prefix = $root.TrimEnd('\') + '\'
    if (-not $absolute.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) { throw '本地工作台路径无效。' }
    $absolute
}

function Test-Digest([string]$File, [string]$Digest) {
    if (-not (Test-Path -LiteralPath $File -PathType Leaf)) { return $false }
    $stream = [IO.File]::OpenRead($File)
    $algorithm = [Security.Cryptography.SHA256]::Create()
    try { [BitConverter]::ToString($algorithm.ComputeHash($stream)).Replace('-', '') -eq $Digest }
    finally { $algorithm.Dispose(); $stream.Dispose() }
}

function Get-VerifiedDownload($Asset) {
    if ($Asset.name -cnotmatch '^[a-zA-Z0-9_.-]+\.(zip|whl)$' -or $Asset.sha256 -cnotmatch '^[a-f0-9]{64}$' -or
        $Asset.url -notmatch '^https://') { throw '版本资源地址无效。' }
    $downloads = Join-Path $root 'downloads'
    [IO.Directory]::CreateDirectory($downloads) | Out-Null
    $path = Assert-InsideRoot (Join-Path $downloads $Asset.name)
    if (Test-Digest $path $Asset.sha256) { return $path }
    $partial = "$path.part"
    if (-not (Test-Digest $partial $Asset.sha256)) {
        $command = @('-q','--fail','--silent','--show-error','--location',
            '--proto','=https','--proto-redir','=https','--connect-timeout','10','--max-time','300',
            '--stderr',(Join-Path $root "logs\$RequestId-download.log"),'--output',$partial)
        for ($attempt = 0; $attempt -lt 3; $attempt++) {
            & curl.exe @command --continue-at - $Asset.url | Out-Null
            if (Test-Digest $partial $Asset.sha256) { break }
            if ($LASTEXITCODE -eq 0 -or $LASTEXITCODE -in 33,36) {
                Remove-Item -LiteralPath $partial -Force -ErrorAction SilentlyContinue
            }
            Start-Sleep -Seconds ($attempt + 1)
        }
        if (-not (Test-Digest $partial $Asset.sha256)) {
            $fallback = "$partial.retry"
            try {
                Invoke-WebRequest -UseBasicParsing -Uri $Asset.url -OutFile $fallback -TimeoutSec 120
                if (Test-Digest $fallback $Asset.sha256) {
                    Move-Item -LiteralPath $fallback -Destination $partial -Force
                }
            } catch {
                [IO.File]::AppendAllText((Join-Path $root "logs\$RequestId-download.log"), ($_.ToString() + [Environment]::NewLine), $utf8)
            } finally {
                if (Test-Path -LiteralPath $fallback) { Remove-Item -LiteralPath $fallback -Force }
            }
        }
        if (-not (Test-Digest $partial $Asset.sha256)) { throw '下载暂时中断或校验未完成。' }
    }
    Move-Item -LiteralPath $partial -Destination $path -Force
    $path
}

function Install-Archive($Asset, [string]$Destination, [string]$RequiredFile) {
    $Destination = Assert-InsideRoot $Destination
    if (Test-Path -LiteralPath (Join-Path $Destination $RequiredFile) -PathType Leaf) { return }
    $archive = Get-VerifiedDownload $Asset
    $scratch = Assert-InsideRoot (Join-Path $root ('extract-' + [guid]::NewGuid().ToString('N')))
    try {
        [IO.Compression.ZipFile]::ExtractToDirectory($archive, $scratch)
        $content = Assert-InsideRoot (Join-Path $scratch $Asset.directory)
        if (-not (Test-Path -LiteralPath (Join-Path $content $RequiredFile) -PathType Leaf)) { throw '资源包内容不完整。' }
        [IO.Directory]::CreateDirectory((Split-Path -Parent $Destination)) | Out-Null
        $previous = $null
        if (Test-Path -LiteralPath $Destination) {
            $previous = Assert-InsideRoot (Join-Path $scratch 'previous')
            Move-Item -LiteralPath $Destination -Destination $previous
        }
        try { Move-Item -LiteralPath $content -Destination $Destination }
        catch {
            if ($previous -and -not (Test-Path -LiteralPath $Destination)) {
                Move-Item -LiteralPath $previous -Destination $Destination
            }
            throw
        }
    } finally {
        if (Test-Path -LiteralPath $scratch) { Remove-Item -LiteralPath $scratch -Recurse -Force }
    }
}

function Run-Logged([string]$Program, [string[]]$Arguments, [string]$Directory, [string]$Step) {
    $log = Join-Path $root "logs\$RequestId-$Step"
    $run = Start-Process -FilePath $Program -ArgumentList $Arguments -WorkingDirectory $Directory `
        -WindowStyle Hidden -PassThru -Wait -RedirectStandardOutput "$log.log" -RedirectStandardError "$log-error.log"
    if ($run.ExitCode -ne 0) { throw "本地准备步骤失败 ($Step)。" }
}

function Prepare-Release([string]$Revision) {
    $manifest = Get-Manifest
    if ($manifest.revision -cne $Revision) { throw '本地工作台版本已更新，请重新选择部署。' }
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $release = Release-Path $Revision
    Set-Stage '下载工作台'
    Install-Archive $manifest.source $release 'scripts\desktop_workbench.py'
    Set-Stage '准备运行环境'
    $python = Join-Path $release 'runtime\python'
    $node = Join-Path $release 'runtime\node'
    Install-Archive $manifest.python $python 'python.exe'
    Install-Archive $manifest.node $node 'node.exe'
    $env:PATH = "$python;$node;$env:PATH"
    $env:LLMR_PYTHON_DEPS = Join-Path $release 'runtime\python-deps'
    $env:PYTHONPATH = $env:LLMR_PYTHON_DEPS
    $dependencies = Join-Path $release '.workbench-dependencies'
    if (-not (Test-Path -LiteralPath $dependencies -PathType Leaf) -or
        -not (Test-Path -LiteralPath (Join-Path $env:LLMR_PYTHON_DEPS 'psutil\__init__.py') -PathType Leaf)) {
        Set-Stage '下载研究组件'
        $wheel = Get-VerifiedDownload $manifest.codexWheel
        $wheelUri = [Uri]::new($wheel).AbsoluteUri
        $constraints = Join-Path $release '.workbench-constraints.txt'
        [IO.File]::WriteAllText($constraints, "openai-codex-cli-bin @ $wheelUri#sha256=$($manifest.codexWheel.sha256)`n", $utf8)
        $env:PIP_CONSTRAINT = [Uri]::new($constraints).AbsoluteUri
        Set-Stage '安装工作台依赖'
        $bootstrap = Join-Path $release 'scripts\bootstrap.ps1'
        $arguments = @('-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',('"' + $bootstrap + '"'))
        for ($attempt = 1; $attempt -le 2; $attempt++) {
            try {
                Run-Logged $powershell $arguments $release "dependencies-$attempt"
                break
            } catch {
                if ($attempt -eq 2) { throw }
                Start-Sleep -Seconds 2
            }
        }
        [IO.File]::WriteAllText($dependencies, $Revision, $utf8)
    }
    Set-Stage '构建工作台网页'
    $npm = Join-Path $node 'node_modules\npm\bin\npm-cli.js'
    Run-Logged (Join-Path $node 'node.exe') @(('"' + $npm + '"'),'run','build') (Join-Path $release 'apps\web') 'build'
    [IO.File]::WriteAllText((Join-Path $release '.workbench-ready'), $Revision, $utf8)
}

function Finish-Job($Connection) {
    With-SelectionLock {
        $state = Read-Selection
        if ($state.job.id -ne $RequestId) { return }
        $state.job.status = if ($Connection) { 'ready' } else { 'failed' }
        if ($Connection) {
            $state.release = $state.job.revision
            $state.job.url = $Connection.url
            $state.job.mcp_url = $Connection.mcp_url
        }
        if ($state.pending -eq $RequestId) {
            if ($Connection) { $state.mode = 'local' }
            $state.pending = ''
        }
        Save-Selection $state
    }
}

function Invoke-Worker {
    $job = With-SelectionLock {
        $state = Read-Selection
        if ($RequestId -cnotmatch '^[a-f0-9]{32}$' -or $state.pending -ne $RequestId -or
            $state.job.id -ne $RequestId -or $state.job.processId -ne $PID) { return }
        $state.job
    }
    if (-not $job) { return }
    try {
        if (-not (Test-Ready $job.revision)) { Prepare-Release $job.revision }
        Set-Stage '启动本地工作台'
        $connection = Connect-Local $job.revision
        Finish-Job $connection
    } catch {
        [IO.File]::AppendAllText((Join-Path $root "logs\$RequestId-deploy-error.log"), ($_.ToString() + [Environment]::NewLine), $utf8)
        Finish-Job $null
        exit 1
    }
}

function Open-Selected {
    $state = Read-Selection
    if ($state.pending -and $state.pending -eq $state.job.id) {
        if (Test-Worker $state.job) { return (Pending-Result $state.job) }
        return (Failure-Result $state.job.stage)
    }
    if ($state.mode -eq 'online') { return (Online-Result) }
    if (-not (Test-Ready $state.release)) { return (Failure-Result '检查本地工作台') }
    try { Connect-Local $state.release } catch { Failure-Result '启动本地工作台' }
}

function Wait-Local {
    $deadline = [datetime]::UtcNow.AddSeconds(12)
    do {
        $state = Read-Selection
        $job = $state.job
        if ($job.id -ne $RequestId) { return (Open-Selected) }
        if ($job.status -eq 'failed') { return (Failure-Result $job.stage) }
        if (-not $state.pending -and $state.mode -eq 'online') { return (Online-Result) }
        if ($job.status -eq 'ready' -and $state.mode -eq 'local') {
            return @{ status = 'ready'; mode = 'local'; url = $job.url; mcp_url = $job.mcp_url }
        }
        if (-not (Test-Worker $job)) { return (Failure-Result $job.stage) }
        Start-Sleep -Milliseconds 350
    } until ([datetime]::UtcNow -ge $deadline)
    Pending-Result $job
}

if ($Action -eq 'Worker') { Invoke-Worker; return }
try {
    $result = switch ($Action) {
        'Open' { Open-Selected }
        'Local' { Get-LocalChoice }
        'Online' {
            With-SelectionLock {
                $state = Read-Selection
                $state.mode = 'online'
                $state.pending = ''
                Save-Selection $state
                Online-Result
            }
        }
        'Wait' { Wait-Local }
    }
    Write-Json $result
} catch {
    Write-Json (Failure-Result '准备本地工作台')
}
