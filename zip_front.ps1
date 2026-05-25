# zip_front.ps1
# Script to cleanly package the frontend application for deployment without node_modules, git, and dist folders.

$projectName = "heavenlydreamslovera-main"
$sourcePath = "C:\Users\Edgar Lovera\OneDrive\Desktop\heavenlydreamslovera-main"
$outputPath = Join-Path $sourcePath "deploy_front.zip"
$tempPath = Join-Path $sourcePath "temp_deploy_pkg"

# Clean up previous runs
if (Test-Path $tempPath) {
    Remove-Item -Recurse -Force $tempPath
}
if (Test-Path $outputPath) {
    Remove-Item -Force $outputPath
}

# Create temp packaging directory
New-Item -ItemType Directory -Path $tempPath -Force | Out-Null

Write-Host "Copying project files to temporary folder..."

# Define items to copy
$itemsToCopy = @(
    "src",
    "public",
    "server",
    "services",
    "scripts",
    "server.ts",
    "package.json",
    "package-lock.json",
    "tsconfig.json",
    "vite.config.ts",
    "index.html",
    ".env",
    "firebase-applet-config.json",
    "metadata.json"
)

foreach ($item in $itemsToCopy) {
    $srcItem = Join-Path $sourcePath $item
    if (Test-Path $srcItem) {
        $destItem = Join-Path $tempPath $item
        Write-Host "Copying $item..."
        Copy-Item -Path $srcItem -Destination $destItem -Recurse -Force
    }
}

Write-Host "Compressing to $outputPath using standard ZIP..."
# Use PowerShell's native Compress-Archive which creates a clean zip file
Compress-Archive -Path (Join-Path $tempPath "*") -DestinationPath $outputPath -Force

# Clean up temp folder
Write-Host "Cleaning up temporary folder..."
Remove-Item -Recurse -Force $tempPath

Write-Host "SUCCESS: deploy_front.zip created successfully!"
