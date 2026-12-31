import { emptyBook, validate } from './core.mjs'

export function openDB() {
  return new Promise((resolve,reject)=>{
    const req = indexedDB.open('xiaoman:'+new URL('.',location.href).pathname,1)
    req.onupgradeneeded = ()=> req.result.createObjectStore('book')
    req.onerror = ()=>reject(req.error)
    req.onsuccess = ()=>resolve(req.result)
    req.onblocked = ()=>reject(new Error('请关闭其他标签页再重试'))
  })
}
export function read(db) {
  return new Promise((resolve,reject)=>{
    const req = db.transaction('book').objectStore('book').get('main')
    req.onerror = ()=>reject(req.error)
    req.onsuccess = ()=>resolve(req.result ?? { revision:0, book:emptyBook() })
  })
}
// IndexedDB serializes competing read/write transactions on this store.
export function commit(db, revision, book) {
  validate(book)
  return new Promise((resolve,reject)=>{
    const tx = db.transaction('book','readwrite')
    const table = tx.objectStore('book')
    const req = table.get('main')
    let problem
    req.onsuccess = ()=>{
      if ((req.result?.revision ?? 0) !== revision) {
        problem = new Error('其他页面已修改账本，请刷新后重试')
        tx.abort()
        return
      }
      try { table.put({revision:revision+1,book},'main') }
      catch (err) { problem = err; tx.abort() }
    }
    tx.oncomplete = ()=>resolve(revision+1)
    tx.onabort = ()=>reject(problem || tx.error || new Error('保存失败，请检查存储空间'))
  })
}
