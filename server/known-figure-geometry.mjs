import {figureKey} from '../figure-geometry.js';
const corrections = {
"08a25ad4076b92fdf6baa34d09c0ea11fbfda4490fb523fe51cf5ad0e227cfa5":[{"number": "Fig. 1", "page": 3, "bbox": {"x": 0.06719572086625225, "y": 0.06195739641810345, "width": 0.8752242642829356, "height": 0.7826862935266539}}, {"number": "Fig. 2", "page": 4, "bbox": {"x": 0.5073276925402045, "y": 0.36162888521586917, "width": 0.43845207865229596, "height": 0.17828556928474668}}, {"number": "Fig. 3", "page": 5, "bbox": {"x": 0.07391529295287748, "y": 0.060692959756509506, "width": 0.871864478239623, "height": 0.33886902530717805}}, {"number": "Fig. 4", "page": 6, "bbox": {"x": 0.11591261849428515, "y": 0.060692959756509506, "width": 0.7794703620485262, "height": 0.7763641102186841}}, {"number": "Fig. 5", "page": 7, "bbox": {"x": 0.1343914417325045, "y": 0.6638292473368227, "width": 0.750912180680369, "height": 0.18081444260793458}}, {"number": "Fig. 6", "page": 8, "bbox": {"x": 0.17134908820894326, "y": 0.06195739641810345, "width": 0.7021952830523361, "height": 0.26806057225791696}}],
"76b4172831ff30060899f50c4065b40dd5672240d1146c3c6413ea3d029e4573":[{"number": "Fig. 1", "page": 2, "bbox": {"x": 0.5160270938655855, "y": 0.4576145701382156, "width": 0.40167561096902027, "height": 0.27016074273039353}}, {"number": "Fig. 2", "page": 4, "bbox": {"x": 0.0977899490874641, "y": 0.072961573886588, "width": 0.36882127687197047, "height": 0.26265668198094155}}, {"number": "Fig. 3", "page": 4, "bbox": {"x": 0.11757713926955528, "y": 0.6548260084886696, "width": 0.764005368691589, "height": 0.2446769774215167}}, {"number": "Fig. 4", "page": 4, "bbox": {"x": 0.5654024664750693, "y": 0.2521922026599376, "width": 0.30292652374607015, "height": 0.17785469124205663}}, {"number": "Fig. 5", "page": 5, "bbox": {"x": 0.11440382281629616, "y": 0.3620534795025317, "width": 0.33568703034122666, "height": 0.19583443390553942}}, {"number": "Fig. 6", "page": 5, "bbox": {"x": 0.5160270938655855, "y": 0.072961573886588, "width": 0.40167561096902027, "height": 0.5272561755627703}}, {"number": "Fig. 7", "page": 6, "bbox": {"x": 0.12271059639322561, "y": 0.6504368020574972, "width": 0.31907379720176493, "height": 0.10444924318482252}}],
"aed9bef2fa72a31704fc50cec07a4b5d3ee9ae463de2701f54f1c8f9c14a5ac6":[{"number": "Fig. 1", "page": 3, "bbox": {"x": 0.09291766338595374, "y": 0.047634978351329224, "width": 0.8137399678876709, "height": 0.3042258238948244}}, {"number": "Fig. 2", "page": 4, "bbox": {"x": 0.09291766338595374, "y": 0.04751491156900141, "width": 0.8137399678876709, "height": 0.4569598571506889}}, {"number": "Fig. 3", "page": 6, "bbox": {"x": 0.09291766338595374, "y": 0.04758248492503328, "width": 0.8137399678876709, "height": 0.4944293594244369}}, {"number": "Fig. 4", "page": 7, "bbox": {"x": 0.09291766338595374, "y": 0.04767254455603847, "width": 0.8137399678876709, "height": 0.41552723481122755}}, {"number": "Fig. 5", "page": 8, "bbox": {"x": 0.09291766338595374, "y": 0.04758248492503328, "width": 0.8137399678876709, "height": 0.49316837188221496}}],
"6a1658a08a4f2d7db0f7d28b6751e8c3adecf60b6032d27e63144035fa1b33ef":[{"number": "Fig. 1", "page": 2, "bbox": {"x": 0.19834607612131025, "y": 0.07171298011684533, "width": 0.6025603553256289, "height": 0.3892428586517778}}, {"number": "Fig. 2", "page": 4, "bbox": {"x": 0.23306738909740002, "y": 0.07171299916887429, "width": 0.5329316946839523, "height": 0.3149165688789527}}, {"number": "Fig. 3", "page": 4, "bbox": {"x": 0.19890583818581875, "y": 0.4301043548213293, "width": 0.6013470413764462, "height": 0.17320245249910035}}, {"number": "Fig. 4", "page": 5, "bbox": {"x": 0.12601117660139555, "y": 0.07171298011684533, "width": 0.7471369548923594, "height": 0.5168703811213597}}, {"number": "Fig. 5", "page": 7, "bbox": {"x": 0.17342542881554876, "y": 0.07171298011684533, "width": 0.6523078349958344, "height": 0.16690202273105195}}, {"number": "Fig. 6", "page": 9, "bbox": {"x": 0.11611749986660669, "y": 0.07171301822090324, "width": 0.7669243460436648, "height": 0.3479031565553993}}],
  "cf9a415baf27b31ddca305be8ecf083c2feacfe24fa0e44f88249cd0866c1887": [
    {
      "number": "Fig. 1",
      "page": 3,
      "bbox": {
        "x": 0.06383593482293964,
        "y": 0.0632218330796974,
        "width": 0.8836237293912171,
        "height": 0.7118778404773928
      }
    },
    {
      "number": "Fig. 2",
      "page": 4,
      "bbox": {
        "x": 0.06383593482293964,
        "y": 0.0632218330796974,
        "width": 0.8836237293912171,
        "height": 0.6258961474890042
      }
    },
    {
      "number": "Fig. 3",
      "page": 5,
      "bbox": {
        "x": 0.17302898123059957,
        "y": 0.0632218330796974,
        "width": 0.66859742261921,
        "height": 0.41473522500281496
      }
    },
    {
      "number": "Fig. 4",
      "page": 7,
      "bbox": {
        "x": 0.058796255757970727,
        "y": 0.0632218330796974,
        "width": 0.8903433014778425,
        "height": 0.8370570699751936
      }
    }
  ]
};
export const sourceGeometryRevision=record=>corrections[record.requestHash]?"source-verified-v2":"";
export function applySourceGeometry(record){const specs=corrections[record.requestHash];if(!specs||record.sourceGeometryApplied||!record.analysis)return false;for(const f of record.analysis.figures){const c=specs.find(c=>figureKey(c.number)===figureKey(f.number));if(c&&f.geometryVerified!=="manual")Object.assign(f,structuredClone(c),{geometryVerified:"source"});}record.sourceGeometryApplied=true;record.geometryRevision="source-verified-v2";return true;}
