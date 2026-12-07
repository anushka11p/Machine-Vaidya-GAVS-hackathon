$ErrorActionPreference='Stop'
$ollamaCommand=Get-Command ollama -ErrorAction SilentlyContinue
$ollamaExecutable=if($ollamaCommand){$ollamaCommand.Source}else{Join-Path $env:LOCALAPPDATA 'Programs\Ollama\ollama.exe'}
if(-not(Test-Path -LiteralPath $ollamaExecutable)){throw 'Install Ollama first, then pull qwen3:4b-instruct once.'}
try {
    $runtime=Invoke-RestMethod http://127.0.0.1:11434/api/version -TimeoutSec 2
    Write-Host "Ollama is already running ($($runtime.version)). Reusing the local runtime."
    exit 0
} catch {}
$env:OLLAMA_HOST='127.0.0.1:11434'
$env:OLLAMA_NO_CLOUD='1'
& $ollamaExecutable serve
