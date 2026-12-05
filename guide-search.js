const guideSearch = document.querySelector('#public-guide-search');
guideSearch.addEventListener('toggle', () => {
  if (!guideSearch.open || guideSearch.dataset.ready) return;
  const host = document.querySelector('#guide-search');
  if (typeof PagefindUI !== 'function') {
    host.textContent = '搜索暂时无法加载，请刷新后重试。';
    return;
  }
  new PagefindUI({
    element: '#guide-search',
    bundlePath: '/pagefind/',
    showImages: false,
    translations: {
      placeholder: '搜索居留、年票、考试…',
      clear_search: '清空',
      load_more: '查看更多',
      search_label: '搜索公开指南',
      zero_results: '没有找到与「[SEARCH_TERM]」相关的指南。',
      many_results: '找到 [COUNT] 项结果',
      one_result: '找到 1 项结果',
      searching: '正在搜索…'
    }
  });
  guideSearch.dataset.ready = 'true';
});
