import {handleSiteMCP} from '../server/site-mcp.mjs';
import {servePublishedAsset,handlePublishedAssetStaging,handlePublishedAssetAdmin} from '../server/published-assets.mjs';
import {publishedAssets} from 'virtual:published-assets';
import { handleApi } from '../server/api.mjs';
import { handleCatalog } from '../server/catalog.mjs';
import * as siteAssets from 'virtual:site-assets';
const {libraryBibliography=[],libraryIdentities=[],reviewedAnalyses={},publicFigures={},assets,ownerOnly,assetStaging,assetAdminUpload=false,ownerLibraryData={papers:[],notes:[]}}=siteAssets;
const types={html:'text/html; charset=utf-8',css:'text/css; charset=utf-8',js:'text/javascript; charset=utf-8',mjs:'text/javascript; charset=utf-8',json:'application/json; charset=utf-8',svg:'image/svg+xml',png:'image/png',webp:'image/webp',jpg:'image/jpeg',pdf:'application/pdf',wasm:'application/wasm',ttf:'font/ttf',pfb:'application/octet-stream',bcmap:'application/octet-stream'};
export default {
  async fetch(request,env,ctx){
    const url=new URL(request.url);
    if(url.pathname==='/api/library-assets'||url.pathname.startsWith('/api/library-assets/')){
      if(assetAdminUpload===true&&typeof env.CHEMLENS_ASSET_UPLOAD_TOKEN==='string'){const authorized=await handlePublishedAssetAdmin(request,env,publishedAssets);if(authorized)return authorized;}
      if(ownerOnly&&assetStaging){const migration=await handlePublishedAssetStaging(request,env,publishedAssets,{ownerOnly,assetStaging});if(migration)return migration;}
      return new Response('Not found',{status:404});
    }
    const runtime={...env,LIBRARY_BIBLIOGRAPHY:libraryBibliography,LIBRARY_IDENTITIES:libraryIdentities,REVIEWED_LIBRARY_ANALYSES:reviewedAnalyses,PUBLIC_FIGURES:publicFigures,CHEMLENS_PRIVATE_LIBRARY:ownerOnly?'1':'0',CHEMLENS_AI_OWNER_ONLY:ownerOnly?'0':'1',OWNER_LIBRARY_DATA:ownerLibraryData};
    if(url.pathname==='/mcp')return handleSiteMCP(request,runtime,r=>handleApi(r,runtime,ctx));
    if(url.pathname==='/api/catalog'||url.pathname.startsWith('/api/catalog/'))return (await handleCatalog(request,runtime))||new Response('Not found',{status:404});
    if(url.pathname.startsWith('/api/')) return handleApi(request,runtime,ctx);
    if(!['GET','HEAD'].includes(request.method))return new Response('Method not allowed',{status:405,headers:{Allow:'GET, HEAD'}});
    let path;try{path=decodeURIComponent(url.pathname)}catch{return new Response('Invalid path',{status:400})}
    if(path.endsWith('/'))path+='index.html';
    const item=assets[path];
    if(!item){const stored=await servePublishedAsset(request,env,publishedAssets);return stored||new Response('Not found',{status:404});}
    if(item.etag&&request.headers.get('If-None-Match')===item.etag)return new Response(null,{status:304,headers:{ETag:item.etag,'Cache-Control':item.immutable?(ownerOnly?'private':'public')+', max-age=31536000, immutable':'no-cache'}});
    const bytes=Uint8Array.from(atob(item.data),c=>c.charCodeAt(0));
    const headers={'Content-Type':types[path.split('.').pop()]||'application/octet-stream','Content-Length':String(bytes.byteLength),...(item.etag?{ETag:item.etag}:{}),'Cache-Control':item.immutable?(ownerOnly?'private':'public')+', max-age=31536000, immutable':path.endsWith('.html')||path.endsWith('.js')||path.endsWith('.css')?'no-cache':'private, max-age=3600','X-Content-Type-Options':'nosniff','Referrer-Policy':'strict-origin-when-cross-origin'};
    if(path.endsWith('.pdf'))headers['Content-Disposition']='inline';
    return new Response(request.method==='HEAD'?null:bytes,{headers});
  }
};
