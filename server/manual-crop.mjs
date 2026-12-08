// Human-selected geometry must be preserved exactly, without automatic whitespace expansion.
import {validBox} from '../figure-geometry.js';
export function manualCropInput(input,record){
 if(!input||input.sourceSha256!==record.requestHash)throw new Error('原始 PDF 与裁剪目标不匹配。');
 if(typeof input.number!=='string'||input.number.length>60||!Number.isInteger(input.page)||input.page<1||input.page>record.pages||!validBox(input.bbox))throw new Error('请选择有效的 PDF 页码和裁剪区域。');
 return {number:input.number,page:input.page,bbox:{x:input.bbox.x,y:input.bbox.y,width:input.bbox.width,height:input.bbox.height}};
}
