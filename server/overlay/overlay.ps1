# Lance les overlays en jeu de TennoPath (appelé par le serveur local).
param([string]$Url = 'http://127.0.0.1:4377')
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$src = Get-Content -Raw -Encoding UTF8 -Path (Join-Path $PSScriptRoot 'WfOverlay.cs')
Add-Type -TypeDefinition $src -ReferencedAssemblies System.Windows.Forms, System.Drawing -Language CSharp
[WfOverlay.App]::Run($Url)
