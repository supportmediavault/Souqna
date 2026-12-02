import {createFileRoute} from '@tanstack/react-router'
import App from '../App'
export type SearchState={view?:string;category?:string;q?:string;store?:string;product?:string}
export const Route=createFileRoute('/')({validateSearch:(s:Record<string,unknown>):SearchState=>({view:typeof s.view==='string'?s.view:undefined,category:typeof s.category==='string'?s.category:undefined,q:typeof s.q==='string'?s.q:undefined,store:typeof s.store==='string'?s.store:undefined,product:typeof s.product==='string'?s.product:undefined}),component:App})
