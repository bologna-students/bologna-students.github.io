const guideSearch = document.querySelector('#public-guide-search');
guideSearch.addEventListener('toggle', () => {
  if (!guideSearch.open || guideSearch.dataset.ready) return;
  const host = document.querySelector('#guide-search');
  if (typeof PagefindUI !== 'function') {
    host.textContent = '搜索暂时无法加载，请刷新后重试。';
    return;
  }
  const normalizeQuery = term => term.trim().replace(/\s+/g, ' ');
  const searchTerm = term => {
    const query = normalizeQuery(term);
    if (/^permesso(?: di soggiorno)?$/i.test(query)) return '居留';
    if (/^bus pass(?:es)?$/i.test(query)) return 'abbonamento';
    if (/^tper\s*年票$/i.test(query)) return 'TPER 年票';
    if (/^almaesami\s*考试$/i.test(query)) return 'AlmaEsami 考试';
    if (/^(tper|almaesami)$/i.test(query)) return query;
    // Pagefind uses exact phrase mode for outer quotes. Preserve word boundaries
    // between Latin/digit and Han runs so mixed queries remain searchable.
    if (/^[\p{L}\p{N}]+$/u.test(query) && /[a-z]/i.test(query) && query.length >= 3) {
      const phrase = query.replace(/([A-Za-z0-9])(?=\p{Script=Han})/gu, '$1 ')
        .replace(/(\p{Script=Han})(?=[A-Za-z0-9])/gu, '$1 ');
      return '"' + phrase + '"';
    }
    return query;
  };
  new PagefindUI({
    element: '#guide-search',
    bundlePath: '/pagefind/',
    showSubResults: true,
    processTerm: searchTerm,
    processResult: (result) => {
      const query = host.querySelector('input')?.value.replace(/\s+/g, '') || '';
      if (!/(?:周末|周日).*自习/.test(query) || !result.url?.endsWith('/student-services.html')) return result;
      const section = result.sub_results?.find(item => item.url?.endsWith('#weekend-study-rooms'));
      if (section) {
        result.url = section.url;
        result.meta.title = section.title;
        result.excerpt = section.excerpt;
        result.plain_excerpt = section.plain_excerpt;
        result.sub_results = [];
      }
      return result;
    },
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
  // Reset whitespace-only input before the Pagefind UI's input handler runs.
  host.addEventListener('input', event => {
    if (event.target.matches('input[type="text"], input[type="search"]') && !event.target.value.trim()) event.target.value = '';
  }, true);
  host.addEventListener('keydown', event => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const input = host.querySelector('input');
    const links = Array.from(host.querySelectorAll('.pagefind-ui__result-link')).filter(link => link.getClientRects().length);
    if (!input || !links.length) return;
    const index = links.indexOf(event.target);
    if (event.target === input && event.key === 'ArrowDown') { event.preventDefault(); links[0].focus(); }
    else if (index >= 0) {
      event.preventDefault();
      (event.key === 'ArrowUp' ? (links[index - 1] || input) : (links[index + 1] || links[index])).focus();
    }
  });
  guideSearch.dataset.ready = 'true';
});
