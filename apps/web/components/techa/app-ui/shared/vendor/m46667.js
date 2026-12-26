// vendored module 46667 (d3 family) — extracted from pro.reactbits.dev docs bundle
import * as o from "./m82302.js";
import * as n from "./m35661.js";
import * as i from "./m81860.js";
import * as s from "./m6798.js";
import * as u from "./m8153.js";
function d(t,e){var r=(0,n.A)(!0),d=null,h=i.A,l=null,a=(0,s.i)(c);function c(n){var i,s,u,c=(n=(0,o.A)(n)).length,k=!1;for(null==d&&(l=h(u=a())),i=0;i<=c;++i)!(i<c&&r(s=n[i],i,n))===k&&((k=!k)?l.lineStart():l.lineEnd()),k&&l.point(+t(s,i,n),+e(s,i,n));if(u)return l=null,u+""||null}return t="function"==typeof t?t:void 0===t?u.x:(0,n.A)(t),e="function"==typeof e?e:void 0===e?u.y:(0,n.A)(e),c.x=function(e){return arguments.length?(t="function"==typeof e?e:(0,n.A)(+e),c):t},c.y=function(t){return arguments.length?(e="function"==typeof t?t:(0,n.A)(+t),c):e},c.defined=function(t){return arguments.length?(r="function"==typeof t?t:(0,n.A)(!!t),c):r},c.curve=function(t){return arguments.length?(h=t,null!=d&&(l=h(d)),c):h},c.context=function(t){return arguments.length?(null==t?d=l=null:l=h(d=t),c):d},c}
export { d as A };