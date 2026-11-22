import ts from'typescript';import{readdir,readFile,writeFile}from'node:fs/promises';
const root=new URL('../src/',import.meta.url);
for(const file of await readdir(root)){
 if(!file.endsWith('.tsx')||['i18n.tsx','GlobalPreferences.tsx'].includes(file))continue;
 const url=new URL(file,root),source=await readFile(url,'utf8');
 if(source.includes('// solace-localized'))continue;
 const tree=ts.createSourceFile(file,source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);let changed=false;
 const result=ts.transform(tree,[context=>{
  const visit=node=>{
   if(ts.isJsxText(node)){
    const raw=node.text.replace(/\s+/g,' '),text=raw.trim();
    if(text.length>1&&/[\p{L}]/u.test(text)){
     changed=true;return ts.factory.createJsxSelfClosingElement(ts.factory.createIdentifier('T'),undefined,ts.factory.createJsxAttributes([ts.factory.createJsxAttribute(ts.factory.createIdentifier('text'),ts.factory.createStringLiteral(raw))]));
    }
   }
   // Preserve option values when labels become translated.
   if(ts.isJsxElement(node)&&node.openingElement.tagName.getText(tree)==='option'&&!node.openingElement.attributes.properties.some(p=>ts.isJsxAttribute(p)&&p.name.text==='value')){
    const text=node.children.length===1&&ts.isJsxText(node.children[0])?node.children[0].text.trim():null;
    if(text)node=ts.factory.updateJsxElement(node,ts.factory.updateJsxOpeningElement(node.openingElement,node.openingElement.tagName,node.openingElement.typeArguments,ts.factory.createJsxAttributes([...node.openingElement.attributes.properties,ts.factory.createJsxAttribute(ts.factory.createIdentifier('value'),ts.factory.createStringLiteral(text))])),node.children,node.closingElement);
   }
   return ts.visitEachChild(node,visit,context);
  };return node=>ts.visitNode(node,visit);
 }]);
 if(changed)await writeFile(url,"// solace-localized\n"+(/import\s*\{[^}]*\bT\b/.test(source)?'':"import {T} from './i18n';\n")+ts.createPrinter().printFile(result.transformed[0]));
 result.dispose();
}
