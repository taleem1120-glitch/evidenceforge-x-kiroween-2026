param([Parameter(Mandatory=$true)][string]$Fixture)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
Get-WinEvent -Path $Fixture -Oldest | ForEach-Object {
    [Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($_.ToXml()))
}
