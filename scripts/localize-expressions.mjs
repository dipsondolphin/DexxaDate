import ts from'typescript';import{readdir,readFile,writeFile}from'node:fs/promises';
const root=new URL('../src/',import.meta.url);
const literal=e=>ts.isStringLiteral(e)||(ts.isConditionalExpression(e)&&literal(e.whenTrue)&&literal(e.whenFalse));
for(const file of await readdir(root)){
 if(!file.endsWith('.tsx')||['i18n.tsx','GlobalPreferences.tsx'].includes(file))continue;
 const url=new URL(file,root),source=await readFile(url,'utf8');if(source.includes('// solace-expressions-localized'))continue;
 const tree=ts.createSourceFile(file,source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);let changed=false;
 const result=ts.transform(tree,[context=>{const visit=node=>{if(ts.isJsxExpression(node)&&node.expression&&!ts.isJsxAttribute(node.parent)&&(literal(node.expression)||['f.label','section','p.tagline','f.name'].includes(node.expression.getText(tree)))){changed=true;return ts.factory.createJsxSelfClosingElement(ts.factory.createIdentifier('T'),undefined,ts.factory.createJsxAttributes([ts.factory.createJsxAttribute(ts.factory.createIdentifier('text'),ts.factory.createJsxExpression(undefined,node.expression))]));}return ts.visitEachChild(node,visit,context);};return node=>ts.visitNode(node,visit);}]);
 if(changed)await writeFile(url,'// solace-expressions-localized\n'+ts.createPrinter().printFile(result.transformed[0]));result.dispose();
}
