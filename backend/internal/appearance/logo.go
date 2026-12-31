package appearance

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"image"
	"image/jpeg"
	"image/png"
	"io"
	"runtime"

	"golang.org/x/image/draw"
	"golang.org/x/image/webp"
)

const (
	maxFile   = 2 << 20 // bytes of an uploaded picture
	maxSide   = 8192    // pixels
	maxPixels = 4 << 20 // 2048 × 2048: unpacked, some 40 MB

	// What is stored fits in this. The console shows a square of 52 × 52, on sharp screens with twice the
	// pixels; the width is for a wide logo.
	drawnWidth, drawnHeight = 640, 128

	// A JPEG may have many scans, each of which goes over the whole picture. Ordinary ones have about ten; a
	// small file with a hundred thousand would keep the server busy for hours.
	maxScans = 200
)

// picture is a logo as it is stored and served.
type picture struct {
	png           []byte
	width, height int
	version       string
}

// unpacking lets one picture be unpacked at a time: ten large ones together would need half a gigabyte.
var unpacking = make(chan struct{}, 1)

// drawn makes the logo from an uploaded file: it unpacks it and draws the pixels anew, so that nothing
// else of the file is ever served to anybody. An animated picture becomes its first frame. A file that is
// no use is refused with the code of why.
func drawn(ctx context.Context, file []byte) (p *picture, code string, err error) {
	if len(file) > maxFile {
		return nil, "too_large", nil
	}
	config, decode := decoder(file)
	if decode == nil {
		return nil, "not_image", nil
	}
	// The size is in the head of the file. Unpacking makes room for what the head says.
	c, err := config(bytes.NewReader(file))
	switch {
	case err != nil || c.Width <= 0 || c.Height <= 0:
		return nil, "not_image", nil
	case c.Width > maxSide || c.Height > maxSide || c.Width*c.Height > maxPixels:
		return nil, "too_many_pixels", nil
	}

	select {
	case unpacking <- struct{}{}:
		defer func() { <-unpacking }()
	case <-ctx.Done():
		return nil, "", context.Cause(ctx)
	}
	to, err := scaled(decode, file)
	if c.Width*c.Height > maxPixels/16 {
		runtime.GC() // or the next one is unpacked beside what this one has left
	}
	if err != nil {
		return nil, "not_image", nil
	}
	var out bytes.Buffer
	if err := (&png.Encoder{CompressionLevel: png.BestCompression}).Encode(&out, to); err != nil {
		return nil, "", err
	}
	sum := sha256.Sum256(out.Bytes())
	return &picture{out.Bytes(), to.Rect.Dx(), to.Rect.Dy(), hex.EncodeToString(sum[:8])}, "", nil
}

func scaled(decode func(io.Reader) (image.Image, error), file []byte) (*image.NRGBA, error) {
	from, err := decode(bytes.NewReader(file))
	if err != nil {
		return nil, err
	}
	size := fit(from.Bounds().Dx(), from.Bounds().Dy())
	to := image.NewNRGBA(size)
	draw.CatmullRom.Scale(to, size, from, from.Bounds(), draw.Src, nil)
	return to, nil
}

// decoder recognises a picture by its content; the name and the type of a file say nothing.
func decoder(file []byte) (config func(io.Reader) (image.Config, error), decode func(io.Reader) (image.Image, error)) {
	switch {
	case bytes.HasPrefix(file, []byte("\x89PNG\r\n\x1a\n")):
		return png.DecodeConfig, png.Decode
	case bytes.HasPrefix(file, []byte("\xff\xd8\xff")):
		// Inside a scan the byte FF is never followed by DA, so these are the scans.
		if bytes.Count(file, []byte("\xff\xda")) > maxScans {
			return nil, nil
		}
		return jpeg.DecodeConfig, jpeg.Decode
	case len(file) > 12 && bytes.HasPrefix(file, []byte("RIFF")) && string(file[8:12]) == "WEBP":
		return webp.DecodeConfig, webp.Decode
	}
	return nil, nil
}

// fit is the size at which a picture is drawn: the largest that fits, but never larger than it is.
func fit(width, height int) image.Rectangle {
	if width <= drawnWidth && height <= drawnHeight {
		return image.Rect(0, 0, width, height)
	}
	if width*drawnHeight > height*drawnWidth {
		return image.Rect(0, 0, drawnWidth, max(1, (height*drawnWidth+width/2)/width))
	}
	return image.Rect(0, 0, max(1, (width*drawnHeight+height/2)/height), drawnHeight)
}
