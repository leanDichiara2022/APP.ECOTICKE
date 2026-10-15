Add-Type -AssemblyName System.Drawing
$imgPath = 'C:\Users\lean0\OneDrive\Desktop\AppTickEco\public\images\TickECO-Photoroom.png'
$outPath = 'C:\Users\lean0\OneDrive\Desktop\AppTickEco\public\images\TickECO-icon-white.png'

$img = [System.Drawing.Image]::FromFile($imgPath)
$bmp = New-Object System.Drawing.Bitmap($img.Width, $img.Height)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.Clear([System.Drawing.Color]::White)
$g.DrawImage($img, 0, 0, $img.Width, $img.Height)

# Create 512x512 scaled version
$bmp512 = New-Object System.Drawing.Bitmap(512, 512)
$g512 = [System.Drawing.Graphics]::FromImage($bmp512)
$g512.Clear([System.Drawing.Color]::White)

# calculate aspect ratio to fit inside 512
$ratio = [Math]::Min(512 / $img.Width, 512 / $img.Height)
$newWidth = [int]($img.Width * $ratio * 0.9) # 10% padding
$newHeight = [int]($img.Height * $ratio * 0.9)
$x = [int]((512 - $newWidth) / 2)
$y = [int]((512 - $newHeight) / 2)

$g512.DrawImage($img, $x, $y, $newWidth, $newHeight)

$bmp512.Save($outPath, [System.Drawing.Imaging.ImageFormat]::Png)

$g.Dispose()
$bmp.Dispose()
$g512.Dispose()
$bmp512.Dispose()
$img.Dispose()

Write-Output 'Imagen creada correctamente.'
