'use strict';
importScripts('./adaptive.js','./adaptive-research.js');
self.onmessage=({data:d})=>{
  try{
    const result=AdaptiveResearch.replay(d.markets,d.mode,d.until,d.cfg);
    self.postMessage({result});
  }catch(e){self.postMessage({error:e.message});}
};
