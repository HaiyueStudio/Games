# Native HYA wallpaper materials

The enhanced Wallpaper Engine converter uses unreleased Engine HYA capabilities. The reviewed source
identity is the full commit in `config/engine-candidate.json`; Pages checks out that exact revision,
builds the public packages, installs their candidate tarballs and checks the required HYA exports.
The pin must be updated to the final reviewed Engine fix commit before final CI validation. This is
not an npm release, and a successful local build does not establish that a Pages run has passed.
For local development, use the corresponding Engine checkout before building Games:

```powershell
cd D:\HaiyueStudio\Engine
npm run build
npm run pack:candidates
cd ..\Games
npm run deps:local -- --engine-only
npm run build:target -- game:jigsaw-puzzle
```

This installs local Engine/Spec/Extensions packages without changing the published-version lockfile
or the UI package. Development installation retains the independent published controller aliases.

Import an embedded native `.hya` through the image upload menu. All pieces share one offscreen scene.
Supported capabilities include sprite/path/shape animation, particle atlas playback and lifetime dynamics,
masked normal displacement, local contrast, final bloom and embedded audio. The motion button pauses
both the animation and its music; hiding or leaving the game also stops music. A pointer gesture unlocks
browser audio. The existing Engine IndexedDB save retains the original HYA and puzzle progress.

Import, restoration of saved native HYA and portable-HYA export run in `hya-import.worker.js`.
The versioned protocol permits one job at a time, transfers owned binary buffers, bounds input size
and error text, and has a 30-second task deadline. A newer worker request, cancellation or game
destruction terminates the previous worker; late replies cannot publish an obsolete result. Worker
startup, decoding, message and timeout failures are explicit errors, with no main-thread parser
fallback. Native import hands the already parsed document to `HyaWallpaper`; serializing its saved
data URI does not trigger an immediate second parse on the main thread.

When a board already exists, a failed import or admission check retains that board and its committed
save. Failed startup restoration retains the unread progress and blocks automatic overwrite until
an explicit reset. Export failure leaves gameplay unchanged. The immutable-media/small-progress
save order remains: commit new media, commit its progress reference, then retire the previous media.

The native host checks its render plan before creating the first RTT texture. At the requested
resolution, intermediate targets are limited to **256 MiB**, with **128 × 1024² estimated blur
samples per frame**. The estimate includes canvas color/depth, stage source/cache targets,
Gaussian targets, shared node-effect targets, mask sources and inherited blur/shadow work. Over-budget
documents are rejected explicitly rather than silently dropping effects. This is an intermediate
working-set/admission policy, not a bound on all decoded media, audio, driver allocations or process
memory; the picture atlas has its separate 32-megapixel bound. Ordinary 4K source materials remain
eligible within these limits. Static-content caching also excludes nodes with effects or composites,
whose independent tracks can animate despite an empty top-level track list.

Convert the private Workshop example locally:

```powershell
node scripts/convert-wallpaper-hya.mjs --source D:/steam/steamapps/workshop/content/431960/2020800180 --assets D:/steam/steamapps/common/wallpaper_engine/assets --output artifacts/wallpaper-engine/2020800180/仙境-4K-motion.hya
```

Conversion emits a capability/fidelity report beside the HYA. Unknown configurations stay explicit.
Original artwork, complete sprite sheets, normal/mask data and MP3 bytes are embedded. Source GLSL
and scripts are never evaluated. Inspect `omitted` and `differences` in each report: unknown particle
components, additional emitters/renderers, unsupported repetitions and angular force/drag receive
source paths and omission reasons. `--strict` rejects a conversion containing any omission with
`E_WALLPAPER_CONVERSION_LOSS` before writing the new HYA/report; an existing output is retained.
Without strict mode, the output remains available and is labeled partial reconstruction when it
omits features. An empty omission list still does not establish pixel equivalence: seeded noise,
emission distribution and the bloom kernel can differ from Wallpaper Engine. Private converted media
stays in ignored artifacts.

```powershell
# Add --strict when every unsupported source component must prevent output:
node scripts/convert-wallpaper-hya.mjs --source D:/steam/steamapps/workshop/content/431960/2020800180 --assets D:/steam/steamapps/common/wallpaper_engine/assets --output artifacts/wallpaper-engine/2020800180/仙境-4K-motion.hya --strict
```

Browser evidence: `artifacts/gamepad/jigsaw-hya.json`. The verifier covers isolated effect pixels,
masked motion, stream playback/pause, autosave restoration, export/import and GPU teardown.
These existing result files describe their recorded builds; the post-audit changes still require
their final candidate/CI/browser results to be recorded by the maintainer.

The default verifier runs public self-contained fixtures without requiring Workshop files.
`jigsaw-hya-motion` and `jigsaw-hya-clouds` are private-corpus cases: explicitly selecting either
requires `JIGSAW_HYA_SAMPLE` pointing to an existing local material, otherwise validation fails before
starting Chrome. Supplying the sample also enables the real-material portion of `jigsaw-hya`.
For both private cases, use the revision-4 cloud material, since the clouds case checks its authored
cloud/mist nodes. Their omission from an unconfigured public default run is explicit corpus selection,
not a successful private-material result.

The refined conversion plays fire/fog sheets once per particle lifetime with adjacent-frame blending,
matching the source's default sequence semantics ([source documentation](https://docs.wallpaperengine.io/en/scene/particles/component/general.html)).
Particle size uses source width; contrast/bloom use the source blur scale, multiplicative brightness
and saturation. Native encoded 2D colors convert once when entering the 3D puzzle atlas. Preview uses
the same source texture. Static contrast is cached, animated layers remain active, and each HYA frame
is shared directly with the atlas without an intermediate full-frame GPU copy.

Large media now lives in a separate Engine save envelope written once per source. Normal moves write
only small progress references; previous saves migrate automatically and portable exports stay complete.
Monotonic wall time and transport-aware stream synchronization avoid decoder seeks caused by frame jitter.
The 30 fps scheduler retains its fractional remainder so display-clock jitter cannot repeatedly defer
an animation update to a third display frame.

Local Chrome/WebGPU measurement, idle playback plus three arrangement clicks, same source/device:
before: p99 600.02 ms, maximum 650.04 ms, 3 music seeks; after: p99 16.79 ms, maximum 16.81 ms,
0 music seeks and no long tasks. A known authored gray pixel now reads 100 instead of 168.
Evidence: `artifacts/gamepad/hya-profile-before.json`, `hya-profile-after.json` and corresponding
`hya-color-*.json`. These are local measurements, not a universal frame-time guarantee or a live
pixel comparison against Wallpaper Engine. Noise and emission sampling remain approximations.

For a longer 64-piece browser run after building the preview site:

```powershell
$env:GAMEPAD_CASE='jigsaw-hya'
$env:JIGSAW_HYA_SAMPLE='D:\HaiyueStudio\Games\artifacts\wallpaper-engine\2020800180\仙境-4K-motion.hya'
$env:JIGSAW_HYA_PROFILE='steady'
$env:JIGSAW_HYA_PROFILE_GRID='8'
$env:JIGSAW_HYA_PROFILE_MS='30000'
node scripts/verify-gamepad.mjs
```

The verifier checks original color values, music-clock continuity, no decoder correction seeks,
no repeated media writes, static-cache reuse, pause/resume, saved reload and GPU teardown.

The earlier 31.7-second samples with 64 pieces passed in both classic and glass modes: display-frame
p99 16.78 ms, no long tasks, no music seeks and no media rewrites. Native animation updates averaged
29.99/29.98 fps; music and wall time differed by less than 2 ms. See `hya-profile-steady.json` and
`hya-profile-glass.json` alongside the short comparison. Use `JIGSAW_HYA_PROFILE_CUT='glass'` for the
glass run. The Engine package gate also passed with the existing package and consumer byte limits.

Conversion revision 3 (`仙境-4K-motion.hya`) also separates birth-direction noise from continuous
acceleration. The early `enhanced` material contains 64 fps loops and per-frame random forces; updating
the application does not rewrite those embedded descriptors. Reimport the new material to apply its
lifetime-blended fog/fire, coherent initial velocity and explicit default alpha fades. Omitted fade-in
and fade-out values of an existing alpha-fade operator use 0.5; absent operators remain absent. See
[source operator semantics](https://docs.wallpaperengine.io/en/scene/particles/component/operator.html)
and [independent default reconstruction](https://github.com/Almamu/linux-wallpaperengine/blob/master/src/WallpaperEngine/Data/Parsers/ObjectParser.cpp).

`GAMEPAD_CASE=jigsaw-hya-motion` reads native output and the actual puzzle atlas. The original masked
displacement moves cloud and branch regions while leaving unmasked rocks fixed; the same image without
effects remains pixel-identical. This separately checks image motion instead of inferring it from
particle changes. Debug GPU readback is available only with the verification flag and is never called
by normal playback. Motion evidence is `artifacts/gamepad/workshop-motion.json` and its PNG frames.
An attempted native Wallpaper Engine pop-out did not expose a readable window on this machine, so
these checks verify source semantics and reconstructed pixels, not a direct native frame match.
Conversion reports explicitly label noise/distribution differences as approximate.

Revision 4 (`仙境-4K-clouds.hya`) adds an explicit authored reconstruction profile for this artwork.
Three masked cloud cutouts repeatedly drift to the right and fade over their lifetimes. Dark rock and
branch silhouettes are excluded by painted coverage and luminance. Original source fog is retained;
thin normal-blended mist trails linger on the left and below the right cloud bank. Masked branch
displacement is wider and slower. These layers use existing HYA particle dynamics, lifetime opacity,
aspect ratios and image displacement; no new playback extension or per-frame CPU image processing is
needed. This profile follows the requested visual behavior and is labeled `authored-motion-reconstruction`,
not an exact translation of the original source shader.

Reproduce on Windows, preserving the source folder and previous materials:

```powershell
node scripts/convert-wallpaper-hya.mjs --source D:/steam/steamapps/workshop/content/431960/2020800180 --assets D:/steam/steamapps/common/wallpaper_engine/assets --output artifacts/wallpaper-engine/2020800180/仙境-4K-clouds.hya --motion-profile scripts/wallpaper-engine/profiles/2020800180.json
```

The optional profile is bound to the original artwork SHA-256 and rejects another image. Its offline
Windows System.Drawing decoder prepares bounded cutouts; only ordinary embedded PNGs and native HYA
descriptors enter playback. Original artwork/audio bytes remain intact. Reimport the new material to
replace older embedded effect descriptors; application updates alone do not rewrite saved materials.

Native HYA rendering now retains up to 4096 pixels along the longest side, subject to the GPU limit.
The picture atlas uses matching color density while the contour mask and save poster remain small.
Atlas color storage is bounded to 32 megapixels and device dimensions, with density reduced as needed.
Shelf packing considers achievable density within both bounds, and picture regions align to physical
texels while their contour masks keep independent UV coordinates. Zoom reuses these textures instead
of allocating or reloading them. Static images/video retain their
existing resolution policy. Saved HYA retains the original source so high-resolution playback also
works after restoring a save.

`GAMEPAD_CASE=jigsaw-hya-clouds` isolates copied clouds and residual mist from image displacement and
other particles, checking both native pixels and the actual puzzle atlas. `jigsaw-hya-resolution` uses
a 4096-pixel stripe fixture in classic/glass modes, comparing fine detail with the small poster and
verifying that zoom creates no textures. The verification-only frame hook can read native atlas density;
normal gameplay never reads back full-frame pixels.

Earlier local 4K run with 64 glass pieces: 31.7 seconds, display-frame p99 16.785 ms, maximum 17 ms,
no long tasks, no music correction seeks, and no media rewrites during arrangement autosaves.
Evidence: `artifacts/gamepad/hya-profile-clouds4k-glass.json`, `clouds-motion.json`, `workshop-motion.json`
and `hya-resolution.json`. The resolution fixture reconstructs original four-pixel stripes rather than
using contrast alone, because low-resolution aliasing can produce misleading high contrast. Native
frame comparisons still do not constitute a live Wallpaper Engine pixel match.
