/* 在页面脚本之前抢先执行（MAIN world, document_start）。
 * 平台编辑器用 addEventListener('beforeunload', ...) 注册离开拦截，
 * 关闭/刷新标签时浏览器会弹“是否离开网站？更改可能未保存”确认框。
 * 这里拦截该类监听注册，使标签可被直接关闭，不再弹确认框。
 * 只屏蔽 beforeunload，不影响 unload / pagehide 等正常卸载流程。
 */
(() => {
  const BLOCK = 'beforeunload';
  const wrap = (target) => {
    if (!target || typeof target.addEventListener !== 'function' || target.__sacpUnloadWrapped) return;
    target.__sacpUnloadWrapped = true;
    const orig = target.addEventListener;
    target.addEventListener = function (type, listener, opts) {
      if (String(type).toLowerCase() === BLOCK) return; // 不注册离开拦截
      return orig.call(this, type, listener, opts);
    };
  };
  wrap(window);
  if (document) wrap(document);
})();
