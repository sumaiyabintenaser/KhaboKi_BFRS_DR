# Launch the restaurant finder with live provider listings enabled.
$env:RUCHI_LIVE_PROVIDERS = '1'
python (Join-Path $PSScriptRoot 'server.py')
