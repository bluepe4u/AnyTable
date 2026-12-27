# The 3D pieces

Python scripts that model the pieces in Blender. Players never load anything from this folder.
Run from here, with Python and `pip install bpy` (Blender as a package, no window needed):

    python sheet.py Hat Chip          # a preview of the named pieces (or all) in sheet.png
    python export.py /tmp/raw         # every piece as a .glb file
    node shrink.mjs /tmp/raw ../../public/ds/pieces
    node stills.js mafia              # the still pictures again (from the repository's root it's
                                      # tools/pieces/stills.js; needs `npm ci`)
    node stills.js mats-phone         # the home page's mats and the round tables (mats, table-poker) lie exactly
    node stills.js table-poker        # over the live 3D; after new words on the mats draw `mats` again (a test checks)

`shrink.mjs` needs `@gltf-transform/core`, `/extensions`, `/functions` and `meshoptimizer`, which aren't in
`package.json` because nothing else uses them: `npm install --no-save` them first.

A model from anywhere else works too: save it as `public/ds/pieces/<name>.glb`, about the same size
and standing on the floor like the one it replaces. Materials named as in `stage.js` get the site's
colours, any others keep their own.

Browsers without a graphics card get the still pictures, because drawing 3D on the processor freezes
the page. That includes headless browsers and cloud machines: add `?3d` to a page's address to draw
the 3D there anyway, for a screenshot.
