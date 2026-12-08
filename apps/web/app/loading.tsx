export default function RouteLoading(){
 return <div className="route-loading" role="status" aria-busy="true">
  <span className="skeleton skeleton-title" aria-hidden="true"/>
  <span className="skeleton skeleton-line" aria-hidden="true"/>
  <span className="skeleton skeleton-line skeleton-line-short" aria-hidden="true"/>
  <span className="visually-hidden">載入中</span>
 </div>;
}
