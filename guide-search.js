const guideSearch = document.querySelector('#public-guide-search');
guideSearch.addEventListener('toggle', () => {
  if (!guideSearch.open || guideSearch.dataset.ready) return;
  const host = document.querySelector('#guide-search');
  if (typeof PagefindUI !== 'function') {
    host.textContent = '搜索暂时无法加载，请刷新后重试。';
    return;
  }
  const normalizeQuery = term => term.trim().replace(/\s+/g, ' ');
  // Match only the existing community section. Keep the homepage out of Pagefind.
  const community = document.getElementById('home-community-title');
  const isCommunity = term => community &&
    /^(?:(?:telegram|tg)\s*(?:群|社区|交流群)?|(?:学生)?(?:交流|求助)群|学生群|UNI博大精深)$/i.test(normalizeQuery(term));
  const searchTerm = term => {
    const query = normalizeQuery(term);
    if (isCommunity(query)) return '';
    if (/^permesso(?: di soggiorno)?$/i.test(query)) return '居留';
    if (/^bus pass(?:es)?$/i.test(query)) return 'abbonamento';
    // Match the service introduction instead of navigation links. Both published
    // study-room sections mention seats. Loose 自 + 习 + 室 also hits exam offices.
    if (/^学生办事(?:指南)?$/.test(query)) return '"办事入口"';
    if (query === '自习室') return '自习室 座位';
    if (query === '公交年票') return '"公交年票"';
    if (/^12\s*月\s*(?:办事|指南|提醒)$/.test(query)) return '12 月重要事项';
    // The brand and the Chinese subject often occur apart in the same guide.
    const named = query.match(/^(tper|almaesami)\s*(\p{Script=Han}+)?$/iu);
    if (named) return named[2] ? named[1] + ' ' + named[2] : named[1];
    // Pagefind uses exact phrase mode for outer quotes. Preserve word boundaries
    // between Latin/digit and Han runs so mixed queries remain searchable.
    if (/^[\p{L}\p{N}]+$/u.test(query) && /[a-z]/i.test(query) && query.length >= 3) {
      const phrase = query.replace(/([A-Za-z0-9])(?=\p{Script=Han})/gu, '$1 ')
        .replace(/(\p{Script=Han})(?=[A-Za-z0-9])/gu, '$1 ');
      return '"' + phrase + '"';
    }
    return query;
  };
  // Match a guide title or one of its short aliases, not every mention in the body.
  const guideTopic = query => {
    if (/^(?:tper(?:公交)?[年月]票|tper|(?:公交)?[年月]票|buspass(?:es)?|abbonamento)$/i.test(query)) return 'tper';
    if (/^(?:almaesami(?:考试(?:报名)?)?|考试报名|examregistration|appello|pianodistudi)$/i.test(query)) return 'almaesami';
    if (/^学生办事(?:指南)?$/.test(query)) return '学生办事';
    if (/^(?:月度指南|12月(?:办事|重要事项|指南|提醒)?)$/.test(query)) return '月重要事项';
    return '';
  };
  // Trim a dangling final clause only after the last highlighted match.
  const finishExcerpt = item => {
    const excerpt = item.excerpt.replace(/([。！？；，])[^<。！？；，]*…$/u,
      (_, stop) => '，；'.includes(stop) ? '…' : stop);
    return { ...item, excerpt };
  };
  new PagefindUI({
    element: '#guide-search',
    bundlePath: '/pagefind/',
    showSubResults: true,
    excerptLength: 42,
    excerptEllipsis: '…',
    processTerm: searchTerm,
    processResult: (result) => {
      const query = host.querySelector('input')?.value.replace(/\s+/g, '') || '';
      const topic = guideTopic(query);
      const { summary, ...meta } = result.meta;
      const title = meta.title.replace(/\s+/g, '').toLowerCase();
      result = { ...finishExcerpt(result), meta, sub_results: result.sub_results.map(finishExcerpt) };
      if (summary && topic && title.includes(topic)) {
        // Pagefind inserts excerpt HTML. Escape the guide's own description first.
        const text = document.createElement('span');
        text.textContent = summary;
        result.excerpt = text.innerHTML;
        result.plain_excerpt = summary;
        result.sub_results = result.sub_results.filter(item => item.url === result.url);
        return result;
      }
      // Drop noisy subheadings that match a single Han character, e.g. 年 in 学年.
      const phrase = /^(tper|almaesami|考试报名|自习室|公交年票|年票|月票)/i.exec(query)?.[1];
      if (phrase && result.sub_results.length > 1) {
        const precise = result.sub_results.filter(item =>
          (item.title + ' ' + item.plain_excerpt).toLowerCase().includes(phrase.toLowerCase()));
        if (precise.length) result.sub_results = precise;
      }
      if (!result.url.endsWith('/student-services.html')) return result;
      let target;
      if (/^(居留|permesso(?:disoggiorno)?)$/i.test(query)) target = '#housing';
      if (query === '自习室' || /(?:周末|周日).*自习/.test(query)) target = '#weekend-study-rooms';
      const section = target && result.sub_results?.find(item => item.url.endsWith(target));
      if (!section) return result;
      // The UI renders the main excerpt only if the first sub-result has the same URL.
      return { ...result, url: section.url, meta: { ...result.meta, title: section.title },
        excerpt: section.excerpt, plain_excerpt: section.plain_excerpt, sub_results: [section] };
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
  const match = document.createElement('div');
  match.className = 'community-search-result';
  match.innerHTML = '<p class="pagefind-ui__message" role="status">找到 1 项结果</p>' +
    '<div class="pagefind-ui__result"><a class="pagefind-ui__result-link" href="#home-community-title"></a>' +
    '<p class="pagefind-ui__result-excerpt">前往首页的 Telegram 社区入口，查看群介绍和加入方式。</p></div>';
  if (community) match.querySelector('a').textContent = community.textContent;
  const showCommunity = show => {
    host.classList.toggle('community-query', Boolean(show));
    if (show) host.append(match);
    else match.remove();
  };
  host.addEventListener('click', event => {
    if (event.target.closest('.pagefind-ui__search-clear')) showCommunity(false);
  });
  // Reset whitespace-only input before the Pagefind UI's input handler runs.
  host.addEventListener('input', event => {
    if (!event.target.matches('input[type="text"], input[type="search"]')) return;
    if (!event.target.value.trim()) event.target.value = '';
    showCommunity(isCommunity(event.target.value));
  }, true);
  host.addEventListener('keydown', event => {
    if (event.key === 'Escape' && event.target.matches('input')) showCommunity(false);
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
