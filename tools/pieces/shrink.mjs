import {NodeIO} from '@gltf-transform/core';import {KHRONOS_EXTENSIONS} from '@gltf-transform/extensions';import {weld,quantize,prune,dedup,dequantize,simplify} from '@gltf-transform/functions';import {MeshoptSimplifier} from 'meshoptimizer';import fs from 'fs';
// Many of these stand on one table, so they get fewer triangles: as few as change the shape by at most
// this part of its size. (Flat faces get blotches from it, so not the cards, the crown or the houses.)
const COARSE={pawn:.001,tree:.001};
const io=new NodeIO().registerExtensions(KHRONOS_EXTENSIONS);const [,,a,b]=process.argv;fs.mkdirSync(b,{recursive:true});await MeshoptSimplifier.ready;
for(const f of fs.readdirSync(a)){const d=await io.read(a+'/'+f),error=COARSE[f.replace('.glb','')];await d.transform(dequantize(),dedup(),weld(),...error?[simplify({simplifier:MeshoptSimplifier,ratio:0,error})]:[],quantize({quantizePosition:14,quantizeNormal:8}),prune());await io.write(b+'/'+f,d);console.log(f,fs.statSync(a+'/'+f).size,fs.statSync(b+'/'+f).size,d.getRoot().listExtensionsUsed().map(e=>e.extensionName).join())}
