import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compileMedia,mergeMediaOpenAPI} from '../../packages/pac-appgen/media-compile.mjs';
import {compileQueryProfile} from '../../packages/pac-compiler/query-profile.mjs';
const read=x=>JSON.parse(readFileSync(new URL(x,import.meta.url)));
const source=read('./contracts/playback.json');
const query={plan:compileQueryProfile(read('./contracts/catalog.json')),manifest:{sha256:'a'.repeat(64)}};
const compile=x=>compileMedia([{source:x,path:'tracks.json',sha256:'b'.repeat(64)}],query);
const track=x=>x.tracks.assets.orbit_clip;

test('typed tracks generate optional selection and a session-scoped VTT route without accepting local paths',()=>{
 const media=compile(source);
 const api=JSON.parse(mergeMediaOpenAPI('{"paths":{},"components":{"securitySchemes":{}}}',media));
 const schema=api.paths['/playback/feature_playback/open'].post.requestBody.content['application/json'].schema;
 assert.deepEqual(schema.required,['id','accept']);
 assert.equal(schema.additionalProperties,false);
 assert.deepEqual(Object.keys(schema.properties),['id','accept','audioTrackId','captionTrackId']);
 assert.deepEqual(api.paths['/playback/file/{session}/captions/{track}'].get.security,[{mediaCookie:[]}]);
});
test('compiler denies duplicate ordinals, restricted defaults and non-contract file paths',()=>{
 for(const [edit,error] of [
  [x=>{track(x).audio[1].index=0;},/audio bindings/],
  [x=>{track(x).audio[0].roles=['viewer'];},/default audio authority/],
  [x=>{track(x).captions[0].roles=['unbound'];},/caption bindings/],
  [x=>{track(x).captions[0].asset='folder/captions.vtt';},/caption bindings/],
  [x=>{track(x).audio[1].id=track(x).captions[0].id;},/unique IDs/]
 ]){
   const candidate=structuredClone(source);edit(candidate);assert.throws(()=>compile(candidate),error);
 }
});
