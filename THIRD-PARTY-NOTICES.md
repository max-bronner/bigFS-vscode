# Third-party notices

## NihAV VP6 decoder

`src/formats/vp6/` is a TypeScript port of mint's `crates/core/vp6`, which ports NihAV's VP6 decoder as relicensed under the MIT licence for Ruffle. The encoder (`encoder.ts`, `encodeMovie.ts`) is bigFS's own, written as the inverse of that decoder and using its tables; its arithmetic coder follows the structure of libvpx's VP8 boolean encoder (BSD-3-Clause, Copyright (c) 2010 The WebM project authors). That licence:

```
Copyright (c) 2021 Kostya Shishkov

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## xBRZ

`src/core/scaleXbrz.ts` ports the 2×, 3× and 4× scalers of xBRZ by Zenju (https://sourceforge.net/projects/xbrz/), licensed under the GNU General Public License version 3, the licence bigFS is under.

## AMD FidelityFX Super Resolution 1 (RCAS)

`src/core/sharpenRcas.ts` ports Robust Contrast-Adaptive Sharpening (RCAS), `FsrRcasF` and `FsrRcasCon` in `ffx-fsr/ffx_fsr1.h` v1.20210629 of AMD FidelityFX Super Resolution 1 (https://github.com/GPUOpen-Effects/FidelityFX-FSR), licensed under the MIT licence.

```
Copyright (c) 2021 Advanced Micro Devices, Inc. All rights reserved.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.  IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```
