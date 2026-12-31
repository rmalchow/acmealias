package appearance

import (
	"bytes"
	"compress/zlib"
	"context"
	"encoding/binary"
	"hash/crc32"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"os"
	"runtime"
	"runtime/debug"
	"runtime/metrics"
	"strings"
	"sync"
	"testing"
	"time"
)

const script = `<script>alert("planted")</script>`

func chunk(name string, data []byte) []byte {
	b := binary.BigEndian.AppendUint32(nil, uint32(len(data)))
	b = append(append(b, name...), data...)
	return binary.BigEndian.AppendUint32(b, crc32.ChecksumIEEE(b[4:]))
}

const signature = "\x89PNG\r\n\x1a\n"

// flat is a black PNG whose rows are never all in memory: a decompression bomb when it is large.
func flat(width, height int) []byte {
	head := binary.BigEndian.AppendUint32(nil, uint32(width))
	head = binary.BigEndian.AppendUint32(head, uint32(height))
	var data bytes.Buffer
	z, _ := zlib.NewWriterLevel(&data, zlib.BestCompression)
	row := make([]byte, 1+width)
	for range height {
		if _, err := z.Write(row); err != nil {
			panic(err)
		}
	}
	if err := z.Close(); err != nil {
		panic(err)
	}
	return []byte(signature + string(chunk("IHDR", append(head, 8, 0, 0, 0, 0))) + string(chunk("IDAT", data.Bytes())) + string(chunk("IEND", nil)))
}

var bomb = sync.OnceValue(func() []byte { return flat(30000, 30000) }) // takes a while

func encoded(t *testing.T, m image.Image) []byte {
	t.Helper()
	var b bytes.Buffer
	if err := png.Encode(&b, m); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

// after puts something behind the head of a PNG (8 + 25 bytes).
func after(file []byte, more ...[]byte) []byte {
	return bytes.Join([][]byte{file[:33], bytes.Join(more, nil), file[33:]}, nil)
}

func sample(t *testing.T, name string) []byte {
	t.Helper()
	b, err := os.ReadFile("testdata/" + name)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func photo(t *testing.T, width, height int) []byte {
	t.Helper()
	var b bytes.Buffer
	if err := jpeg.Encode(&b, image.NewYCbCr(image.Rect(0, 0, width, height), image.YCbCrSubsampleRatio420), nil); err != nil {
		t.Fatal(err)
	}
	// The place where it was taken, as a camera writes it.
	place := "Exif\x00\x00GPS 47.1234 planted"
	return bytes.Join([][]byte{b.Bytes()[:2], {0xff, 0xe1, 0, byte(len(place) + 2)}, []byte(place), b.Bytes()[2:]}, nil)
}

func TestDrawn(t *testing.T) {
	orange := image.NewNRGBA(image.Rect(0, 0, 40, 10))
	deep := image.NewNRGBA64(image.Rect(0, 0, 40, 10))
	for i := range 400 {
		orange.Set(i%40, i/40, color.NRGBA{0xc2, 0x41, 0x0c, 0xff})
		deep.Set(i%40, i/40, color.NRGBA64{0xc2c2, 0x4141, 0x0c0c, 0xffff})
	}
	small := encoded(t, orange)
	control := binary.BigEndian.AppendUint32(binary.BigEndian.AppendUint32(nil, 1), 0)
	frame := make([]byte, 26)
	binary.BigEndian.PutUint32(frame[4:], 40)
	binary.BigEndian.PutUint32(frame[8:], 10)
	for name, tc := range map[string]struct {
		file          []byte
		code          string
		width, height int
	}{
		"nothing":                  {nil, "not_image", 0, 0},
		"SVG":                      {[]byte(`<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg">` + script + `</svg>`), "not_image", 0, 0},
		"HTML":                     {[]byte("<!DOCTYPE html>" + script), "not_image", 0, 0},
		"GIF":                      {[]byte("GIF89a\x01\x00\x01\x00\x00\x00\x00;"), "not_image", 0, 0},
		"only a signature":         {[]byte(signature), "not_image", 0, 0},
		"PNG":                      {small, "", 40, 10},
		"PNG, 16 bits":             {encoded(t, deep), "", 40, 10},
		"PNG, animated":            {after(small, chunk("acTL", control), chunk("fcTL", frame)), "", 40, 10},
		"PNG, a script behind":     {append(bytes.Clone(small), script...), "", 40, 10},
		"PNG, a script inside":     {after(small, chunk("tEXt", []byte("Comment\x00"+script))), "", 40, 10},
		"PNG, cut off":             {small[:len(small)*2/3], "not_image", 0, 0},
		"PNG, no pixels":           {flat(0, 10), "not_image", 0, 0},
		"PNG, a bomb":              {bomb()[:200], "too_many_pixels", 0, 0},
		"PNG, 8193 × 1":            {flat(8193, 1), "too_many_pixels", 0, 0},
		"PNG, 1 × 8193":            {flat(1, 8193), "too_many_pixels", 0, 0},
		"PNG, 1 × 8192":            {flat(1, 8192), "", 1, 128},
		"PNG, 8192 × 1":            {flat(8192, 1), "", 640, 1},
		"PNG, 2048 × 2048":         {flat(2048, 2048), "", 128, 128},
		"PNG, 2048 × 2049":         {flat(2048, 2049), "too_many_pixels", 0, 0},
		"PNG, 8192 × 512":          {flat(8192, 512), "", 640, 40},
		"PNG, 2 MiB":               {append(bytes.Clone(small), make([]byte, maxFile-len(small))...), "", 40, 10},
		"PNG, 2 MiB and a byte":    {append(bytes.Clone(small), make([]byte, maxFile-len(small)+1)...), "too_large", 0, 0},
		"JPEG with a place":        {photo(t, 1000, 500), "", 256, 128},
		"JPEG, cut off":            {photo(t, 1000, 500)[:400], "not_image", 0, 0},
		"JPEG, CMYK":               {sample(t, "cmyk.jpg"), "", 40, 10},
		"JPEG with too many scans": {append(photo(t, 100, 50), strings.Repeat("\xff\xda", maxScans)...), "not_image", 0, 0},
		"WebP":                     {sample(t, "lossless.webp"), "", 40, 10},
		"WebP, half transparent":   {sample(t, "alpha.webp"), "", 40, 10},
		"WebP, animated":           {sample(t, "animated.webp"), "not_image", 0, 0}, // the decoder has no frames
		"WebP, cut off":            {sample(t, "lossless.webp")[:24], "not_image", 0, 0},
	} {
		p, code, err := drawn(t.Context(), tc.file)
		if err != nil || code != tc.code || (p == nil) != (tc.code != "") {
			t.Errorf("%s: %v %v, want %q", name, code, err, tc.code)
			continue
		}
		if p == nil {
			continue
		}
		m, err := png.Decode(bytes.NewReader(p.png))
		if err != nil || m.Bounds().Dx() != tc.width || m.Bounds().Dy() != tc.height || p.width != tc.width || p.height != tc.height || len(p.version) != 16 {
			t.Errorf("%s: %v, %d × %d, %q", name, err, p.width, p.height, p.version)
			continue
		}
		if bytes.Contains(p.png, []byte("planted")) || bytes.Contains(p.png, []byte("GPS")) {
			t.Errorf("%s: more than pixels got through", name)
		}
		if tc.width == 40 {
			r, g, b, a := m.At(20, 5).RGBA()
			if a>>8 < 0x7f || r <= g || g <= b {
				t.Errorf("%s: %x %x %x %x is not orange", name, r>>8, g>>8, b>>8, a>>8)
			}
		}
	}
}

func TestSamePictureSameAddress(t *testing.T) {
	one, _, _ := drawn(t.Context(), flat(100, 100))
	two, _, _ := drawn(t.Context(), append(flat(100, 100), "more"...))
	three, _, _ := drawn(t.Context(), flat(101, 100))
	if one.version != two.version || one.version == three.version {
		t.Error(one.version, two.version, three.version)
	}
}

func TestWaitingForTurnEnds(t *testing.T) {
	unpacking <- struct{}{}
	defer func() { <-unpacking }()
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Millisecond)
	defer cancel()
	if _, _, err := drawn(ctx, flat(10, 10)); err == nil {
		t.Error("two were unpacked at once")
	}
}

// peak is the most memory in use while fn runs, beyond what was in use before.
func peak(fn func()) (extra uint64) {
	defer debug.SetGCPercent(debug.SetGCPercent(10))
	runtime.GC()
	heap := []metrics.Sample{{Name: "/memory/classes/heap/objects:bytes"}}
	metrics.Read(heap)
	before, done, watched := heap[0].Value.Uint64(), make(chan struct{}), make(chan struct{})
	go func() {
		defer close(watched)
		for {
			metrics.Read(heap)
			if now := heap[0].Value.Uint64(); now > before {
				extra = max(extra, now-before)
			}
			select {
			case <-done:
				return
			case <-time.After(200 * time.Microsecond):
			}
		}
	}()
	fn()
	close(done)
	<-watched
	return extra
}

// large is as large as is allowed, with the most bytes for each pixel that a PNG can have.
func large(t *testing.T) []byte {
	m := image.NewNRGBA64(image.Rect(0, 0, 2048, 2048))
	for i := range m.Pix {
		m.Pix[i] = byte(i / 4096)
	}
	return encoded(t, m)
}

// The size is looked at before anything is unpacked, and large pictures take turns.
func TestMemory(t *testing.T) {
	if len(bomb()) > maxFile {
		t.Fatalf("a bomb of %d bytes is no bomb", len(bomb()))
	}
	allowed := large(t)
	for _, tc := range []struct {
		name string
		file []byte
		once int
		most uint64
	}{{"a bomb", bomb(), 1, 1 << 20}, {"the largest", allowed, 1, 60 << 20}, {"ten of the largest", allowed, 10, 60 << 20}} {
		start := time.Now()
		extra := peak(func() {
			var all sync.WaitGroup
			for range tc.once {
				all.Go(func() {
					if _, _, err := drawn(t.Context(), tc.file); err != nil {
						t.Error(err)
					}
				})
			}
			all.Wait()
		})
		t.Logf("%s: %d kB of a file of %d kB, %v", tc.name, extra>>10, len(tc.file)>>10, time.Since(start))
		if extra > tc.most {
			t.Errorf("%s: %d MB", tc.name, extra>>20)
		}
	}
}

func TestWordmarks(t *testing.T) {
	for text, want := range map[string]string{
		"": "", "ACME Git": "", "Größe 1 – 你好 🚀": "", strings.Repeat("ä", 64): "", strings.Repeat("ä", 65): "too_long",
		"a\nb": "format", "a\tb": "format", "a\x00b": "format", "a\u0085b": "format", "a\u2028b": "format", "a\u2029b": "format",
		"a\u202eb": "format", "a\u2066b": "format", "a\u200fb": "format", "a\u061cb": "format",
	} {
		if got := checkWordmark(text); got != want {
			t.Errorf("%q: %q, want %q", text, got, want)
		}
	}
}
