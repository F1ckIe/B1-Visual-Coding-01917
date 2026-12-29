// stdout is the manifest. --check also detects new and missing files.
import {readFileSync,readdirSync,lstatSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
const root=fileURLToPath(new URL('../',import.meta.url))
const target='evidence/sha256sum.txt'
const files=[]
function walk(dir){
  for(const name of readdirSync(join(root,dir))){
    if(['.git','__pycache__'].includes(name))continue
    const relative=dir+name
    if(relative===target)continue
    const info=lstatSync(join(root,relative))
    if(info.isDirectory())walk(relative+'/')
    else if(info.isFile())files.push(relative)
    else throw Error('Unsupported entry '+relative)
  }
}
walk('')
const content=files.sort().map(p=>createHash('sha256').update(readFileSync(join(root,p))).digest('hex')+'  '+p+'\n').join('')
if(process.argv[2]==='--check'){
  if(readFileSync(join(root,target),'utf8')!==content)throw Error('Manifest mismatch')
  console.log('OK',files.length,'files')
}else process.stdout.write(content)
