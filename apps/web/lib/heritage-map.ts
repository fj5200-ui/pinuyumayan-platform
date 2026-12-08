import {heritageQueryString,type HeritageBounds,type HeritageCluster,type HeritageClusterQuery,type HeritageQuery} from "../../../packages/platform-contract/heritage.ts";

const overview:HeritageBounds=[118,21.8,122.2,26.4];

export function heritageMapViewport({q,category,bbox=overview}:HeritageQuery):HeritageClusterQuery{
 return {q,category,bbox,grid:4};
}

export function heritageMapCellBounds({bbox:[west,south,east,north],grid}:HeritageClusterQuery,{row,column}:Pick<HeritageCluster,"row"|"column">):HeritageBounds|undefined{
 const width=(east-west)/grid;
 const height=(north-south)/grid;
 // Stop subdividing a near-point viewport. Records sharing a point remain in the bounded list.
 if(width<0.000001||height<0.000001)return;
 const precision=1e12;
 return [
  Math.max(west,Math.floor((west+column*width)*precision)/precision),
  Math.max(south,Math.floor((south+row*height)*precision)/precision),
  Math.min(east,Math.ceil((west+(column+1)*width)*precision)/precision),
  Math.min(north,Math.ceil((south+(row+1)*height)*precision)/precision),
 ];
}

export function heritageMapLink(query:HeritageQuery,bbox?:HeritageBounds):string{
 return "/map?"+heritageQueryString({...query,page:1,bbox})+"#place-map";
}
