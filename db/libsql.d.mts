export type Input=string|number|null;
export type QueryResult<T>={results:T[],meta:{changes:number}};
type Bound={all<T=Record<string,unknown>>():Promise<QueryResult<T>>};
export interface Database{
 prepare(query:string):{bind(...args:Input[]):Bound};
 batch<T=Record<string,unknown>>(statements:Bound[]):Promise<QueryResult<T>[]>;
}
export function connect(env:{TURSO_DATABASE_URL?:string;TURSO_AUTH_TOKEN?:string},transport?:typeof fetch):Database;
