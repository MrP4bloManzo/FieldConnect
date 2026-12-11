# Export the existing official FC emblem; no external tools or image services.
# Run on Windows with: pwsh -File scripts/prepare-favicons.ps1
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$projectRoot = Split-Path -Parent $PSScriptRoot
$publicRoot = Join-Path $projectRoot 'public'
$iconDirectory = Join-Path $publicRoot 'assets/icons'
[System.IO.Directory]::CreateDirectory($iconDirectory) | Out-Null
$source = [System.Drawing.Bitmap]::new((Join-Path $publicRoot 'assets/fieldconnect-logo-clean.png'))

try {
    if ($source.Width -ne 6250 -or $source.Height -ne 6250) {
        throw 'The official logo source has changed. Review the emblem crop before exporting.'
    }
    # Only the FC emblem and its circuit traces, above the wordmark and slogan.
    $emblemBounds = [System.Drawing.Rectangle]::new(1450, 1330, 3325, 2125)
    $pngs = @{}
    foreach ($size in @(16, 32, 48, 180)) {
        $bitmap = [System.Drawing.Bitmap]::new($size, $size)
        $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
        $stream = [System.IO.MemoryStream]::new()
        try {
            # An opaque white tile keeps the navy emblem visible on dark tabs.
            # iOS applies its own corner mask to the square 180 px touch icon.
            $graphics.Clear([System.Drawing.Color]::White)
            $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
            $graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
            $width = [single]($size * 0.92)
            $height = [single]($width * $emblemBounds.Height / $emblemBounds.Width)
            $destination = [System.Drawing.RectangleF]::new(($size - $width) / 2, ($size - $height) / 2, $width, $height)
            $graphics.DrawImage($source, $destination, $emblemBounds, [System.Drawing.GraphicsUnit]::Pixel)
            $bitmap.Save($stream, [System.Drawing.Imaging.ImageFormat]::Png)
            $pngs[$size] = $stream.ToArray()
            $name = if ($size -eq 180) { 'apple-touch-icon.png' } else { "favicon-${size}x${size}.png" }
            [System.IO.File]::WriteAllBytes((Join-Path $iconDirectory $name), $pngs[$size])
        } finally {
            $stream.Dispose()
            $graphics.Dispose()
            $bitmap.Dispose()
        }
    }

    # ICO directory with lossless PNG frames at the three browser sizes.
    $ico = [System.IO.MemoryStream]::new()
    $writer = [System.IO.BinaryWriter]::new($ico)
    try {
        $sizes = @(16, 32, 48)
        $writer.Write([uint16]0)
        $writer.Write([uint16]1)
        $writer.Write([uint16]$sizes.Count)
        $offset = 6 + 16 * $sizes.Count
        foreach ($size in $sizes) {
            $writer.Write([byte]$size)
            $writer.Write([byte]$size)
            $writer.Write([byte]0)
            $writer.Write([byte]0)
            $writer.Write([uint16]1)
            $writer.Write([uint16]32)
            $writer.Write([uint32]$pngs[$size].Length)
            $writer.Write([uint32]$offset)
            $offset += $pngs[$size].Length
        }
        foreach ($size in $sizes) { $writer.Write([byte[]]$pngs[$size]) }
        $writer.Flush()
        [System.IO.File]::WriteAllBytes((Join-Path $publicRoot 'favicon.ico'), $ico.ToArray())
    } finally {
        $writer.Dispose()
        $ico.Dispose()
    }
} finally {
    $source.Dispose()
}

Write-Output 'Official FieldConnect favicons exported (16, 32, 48 and 180 px).'
