param([Parameter(Mandatory=$true)][string]$InputPath, [Parameter(Mandatory=$true)][string]$OutputPath, [int]$MaxDimension = 2048)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$image = [System.Drawing.Image]::FromFile($InputPath)
$bitmap = $null
$graphics = $null
$attributes = $null
try {
  if ($image.Width -gt 8192 -or $image.Height -gt 8192 -or $MaxDimension -lt 1 -or $MaxDimension -gt 2048) { throw 'Image authoring dimensions exceed bounds' }
  $ratio = [Math]::Min([double]1, [double]$MaxDimension / [Math]::Max($image.Width, $image.Height))
  $width = [Math]::Max(1, [int][Math]::Round($image.Width * $ratio))
  $height = [Math]::Max(1, [int][Math]::Round($image.Height * $ratio))
  $bitmap = New-Object System.Drawing.Bitmap($width, $height, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
  $graphics.CompositingMode = [System.Drawing.Drawing2D.CompositingMode]::SourceCopy
  $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $attributes = New-Object System.Drawing.Imaging.ImageAttributes
  $attributes.SetWrapMode([System.Drawing.Drawing2D.WrapMode]::TileFlipXY)
  $graphics.DrawImage($image, [System.Drawing.Rectangle]::new(0, 0, $width, $height), 0, 0, $image.Width, $image.Height, [System.Drawing.GraphicsUnit]::Pixel, $attributes)
  $locked = $bitmap.LockBits([System.Drawing.Rectangle]::new(0, 0, $width, $height), [System.Drawing.Imaging.ImageLockMode]::ReadOnly, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  try {
    $bytes = New-Object byte[] ($width * $height * 4)
    [System.Runtime.InteropServices.Marshal]::Copy($locked.Scan0, $bytes, 0, $bytes.Length)
    [System.IO.File]::WriteAllBytes($OutputPath, $bytes)
  } finally { $bitmap.UnlockBits($locked) }
  @{ width = $width; height = $height } | ConvertTo-Json -Compress
} finally {
  if ($attributes) { $attributes.Dispose() }; if ($graphics) { $graphics.Dispose() }; if ($bitmap) { $bitmap.Dispose() }; $image.Dispose()
}
