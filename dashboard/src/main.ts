import {
  createApp,
  ref,
  reactive,
  shallowReactive,
  computed,
  watch,
  nextTick,
} from "vue";
import { FILTERS, MAX_ROWS, TABS, LEVEL_LABEL, ICONS } from "./config";
import {
  type BusEvent,
  type CollectorStatus,
  type Info,
  type NetRequest,
  type SectionId,
  type TabId,
  applyNet,
  categoriesOf,
  curlOf,
  durationLabel,
  fmtTime,
  levelOf,
  methodKey,
  netCategories,
  netSectionText,
  netStatusClass,
  NET_SECTIONS,
  sectionName,
  sizeLabel,
  statusLabel,
  summarize,
  tabOf,
  urlParts,
} from "./model";

type ServerMsg =
  | {
      type: "hello";
      statuses: CollectorStatus[];
      info: Info;
      events: BusEvent[];
    }
  | { type: "event"; event: BusEvent }
  | { type: "status"; status: CollectorStatus }
  | { type: "clear"; scope?: TabId }
  | { type: "info"; info: Info };

createApp({
  setup() {
    const tab = ref<TabId>("js");
    const filter = reactive<Record<TabId, string>>({
      android: "all",
      ios: "all",
      js: "all",
      network: "all",
    });
    const paused = reactive<Record<TabId, boolean>>({
      android: false,
      ios: false,
      js: false,
      network: false,
    });
    const isPaused = computed(() => paused[tab.value]);
    // Events for paused tabs wait here until that tab resumes.
    const queue = shallowReactive<BusEvent[]>([]);
    const queuedHere = computed(
      () => queue.filter((ev) => tabOf(ev) === tab.value).length,
    );
    const conn = ref("Connecting to local agent…");
    const connDown = ref(false);
    const info = ref<Info>({});
    const statusMap = shallowReactive(new Map<string, CollectorStatus>());
    const store = shallowReactive<BusEvent[]>([]);
    const net = shallowReactive(new Map<string, NetRequest>());
    const openIds = reactive(new Set<string>());
    const animate = ref(true);
    const main = ref<HTMLElement | null>(null);
    let atBottom = true;
    let quietTimer = 0;

    const isNet = computed(() => tab.value === "network");
    const activeFilter = computed(() => filter[tab.value]);
    const inView = (ev: BusEvent): boolean =>
      tabOf(ev) === tab.value &&
      (filter[tab.value] === "all" ||
        categoriesOf(ev).includes(filter[tab.value]));
    const rows = computed(() =>
      isNet.value ? [] : store.filter(inView).slice(-MAX_ROWS),
    );
    const netRows = computed(() => {
      const all = [...net.values()];
      return filter.network === "all"
        ? all
        : all.filter((r) => netCategories(r).includes(filter.network));
    });

    const counts = computed(() => {
      const tabs: Record<string, number> = Object.fromEntries(
        TABS.map((t) => [t.id, 0]),
      );
      const f: Record<string, Record<string, number>> = Object.fromEntries(
        TABS.map((t) => [t.id, { all: 0 }]),
      );
      tabs.network = net.size;
      f.network.all = net.size;
      for (const ev of store) {
        const t = tabOf(ev);
        if (t === "network") continue; // counted from the aggregated requests below
        tabs[t]++;
        f[t].all++;
        for (const c of categoriesOf(ev)) f[t][c] = (f[t][c] || 0) + 1;
      }
      for (const e of net.values())
        for (const c of netCategories(e))
          f.network[c] = (f.network[c] || 0) + 1;
      return { tabs, filters: f };
    });
    const tabCounts = computed(() => counts.value.tabs);
    const clearLabel = computed(
      () => `Clear ${TABS.find((t) => t.id === tab.value)?.label ?? ""}`,
    );
    const filterCounts = computed(() => counts.value.filters[tab.value]);

    const footer = computed(() => {
      const extra =
        isPaused.value && queuedHere.value
          ? ` (+${queuedHere.value} paused)`
          : "";
      if (isNet.value)
        return `${netRows.value.length} shown · ${net.size} requests${extra}`;
      return `${rows.value.length} shown · ${store.length} total${extra}`;
    });
    const emptyText = computed(() => {
      if (isNet.value) {
        return net.size
          ? "Nothing matches this filter."
          : "No network requests yet. Make a request in the app; capture needs the JS debugger attached (see the collector status above).";
      }
      return store.length
        ? "Nothing in this view yet."
        : "No events yet. Start your app (and Metro) — events appear here as they arrive.";
    });
    const statusList = computed(() => [...statusMap.values()]);
    const infoItems = computed<[string, string | undefined][]>(() => {
      const i = info.value || {},
        items: [string, string | undefined][] = [];
      const p = i.project || {};
      if (p.isReactNative)
        items.push([
          "Project",
          `${p.name} · RN ${p.reactNativeVersion}${p.expo ? " · Expo" : ""}`,
        ]);
      const m = i.metro || {};
      items.push([
        "Metro",
        m.running ? `running on :${m.port}` : "not running",
      ]);
      const d = i.devices || {};
      const a = d.android?.devices || [];
      items.push([
        "Android",
        d.android && d.android.available === false
          ? d.android.reason
          : `${a.length} device${a.length === 1 ? "" : "s"}`,
      ]);
      const ios = d.ios?.devices || [];
      items.push([
        "iOS Simulator",
        d.ios && d.ios.available === false
          ? d.ios.reason
          : `${ios.length} booted`,
      ]);
      return items;
    });

    // Bulk swaps (hello, tab/filter change, resume) render without per-row animation.
    const quietFor = (ms: number): void => {
      animate.value = false;
      clearTimeout(quietTimer);
      quietTimer = window.setTimeout(() => {
        animate.value = true;
      }, ms);
    };
    const scrollToEnd = (): void => {
      nextTick(() => {
        if (atBottom && main.value)
          main.value.scrollTop = main.value.scrollHeight;
      });
    };
    watch([rows, netRows], scrollToEnd);
    const onScroll = (): void => {
      const el = main.value as HTMLElement;
      atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    };

    const setTab = (t: TabId): void => {
      tab.value = t;
      atBottom = true;
      quietFor(400);
      scrollToEnd();
    };
    const setFilter = (f: string): void => {
      filter[tab.value] = f;
      atBottom = true;
      quietFor(400);
      scrollToEnd();
    };
    const toggle = (key: string): void => {
      if (openIds.has(key)) openIds.delete(key);
      else openIds.add(key);
    };
    const copied = ref("");
    const copyText = async (
      text: string | null,
      key: string,
    ): Promise<void> => {
      if (text == null) return;
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        // clipboard API needs a secure context; fall back to a hidden textarea
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        ta.remove();
      }
      copied.value = key;
      setTimeout(() => {
        if (copied.value === key) copied.value = "";
      }, 1500);
    };
    const copyCurl = (r: NetRequest): Promise<void> =>
      copyText(curlOf(r), "curl" + r.id);
    const netSection = reactive<Record<string, SectionId>>({});
    const sectionOf = (r: NetRequest): SectionId =>
      netSection[r.id] || "request";
    const setSection = (r: NetRequest, s: SectionId): void => {
      netSection[r.id] = s;
    };
    const secCopyKey = (r: NetRequest): string => "sec" + r.id + sectionOf(r);
    const sectionView = (r: NetRequest): string =>
      netSectionText(r, sectionOf(r)) ??
      (r.resBodyNote || "Response body not loaded yet");

    let ws: WebSocket | undefined;
    let retry = 0;
    let lastEventAt = 0;
    // Events arrive one WebSocket message at a time; flushing per message re-renders the whole list for each one.
    // Batch them so a flood costs a few renders per second instead of one per event.
    let pending: BusEvent[] = [];
    let flushTimer = 0;

    const ingest = (list: BusEvent[]): void => {
      for (const ev of list) {
        store.push(ev);
        applyNet(ev, net);
      }
      trimPerTab();
    };
    // The MAX_ROWS cap applies per tab, so a flood in one tab cannot push out another tab's history.
    const trimPerTab = (): void => {
      const count = new Map<string, number>();
      for (const ev of store)
        count.set(tabOf(ev), (count.get(tabOf(ev)) ?? 0) + 1);
      const drop = new Map<string, number>();
      for (const [t, n] of count) if (n > MAX_ROWS) drop.set(t, n - MAX_ROWS);
      if (!drop.size) return;
      const kept = store.filter((ev) => {
        const t = tabOf(ev),
          left = drop.get(t) ?? 0;
        if (left > 0) {
          drop.set(t, left - 1);
          return false;
        }
        return true;
      });
      store.splice(0, store.length, ...kept);
    };
    const flushPending = (): void => {
      flushTimer = 0;
      if (pending.length) ingest(pending.splice(0));
    };
    const schedule = (ev: BusEvent): void => {
      pending.push(ev);
      if (!flushTimer) flushTimer = window.setTimeout(flushPending, 100);
    };
    // Pause applies to the active tab only: its events are held (not dropped) until it is resumed.
    const togglePause = (): void => {
      const t = tab.value;
      paused[t] = !paused[t];
      if (paused[t]) {
        const held = pending.filter((ev) => tabOf(ev) === t);
        pending = pending.filter((ev) => tabOf(ev) !== t);
        queue.push(...held);
      } else {
        const ready = queue
          .filter((ev) => tabOf(ev) === t)
          .sort((a, b) => a.id - b.id);
        const rest = queue.filter((ev) => tabOf(ev) !== t);
        queue.splice(0, queue.length, ...rest);
        quietFor(400);
        ingest(ready);
      }
    };
    // Removes one tab's rows (all rows when no scope): pending, paused and stored events, plus network state.
    const dropScope = (scope?: TabId): void => {
      const drops = (ev: BusEvent): boolean => !scope || tabOf(ev) === scope;
      pending = pending.filter((ev) => !drops(ev));
      const q = queue.splice(0).filter((ev) => !drops(ev));
      queue.push(...q);
      const kept = store.filter((ev) => !drops(ev));
      store.splice(0, store.length, ...kept);
      if (!scope || scope === "network") net.clear();
      openIds.clear();
      quietFor(400);
    };
    const clearAll = (): void => {
      dropScope(tab.value);
      if (ws && ws.readyState === 1)
        ws.send(JSON.stringify({ type: "clear", scope: tab.value }));
    };

    function connect(): void {
      ws = new WebSocket(`ws://${location.host}/ws`);
      ws.onopen = () => {
        retry = 0;
        conn.value = "Connected to local debugger";
        connDown.value = false;
      };
      ws.onmessage = (e: MessageEvent) => {
        const msg = JSON.parse(e.data as string) as ServerMsg;
        if (msg.type === "hello") {
          pending = [];
          store.splice(0);
          net.clear();
          queue.length = 0;
          statusMap.clear();
          msg.statuses.forEach((s) => statusMap.set(s.id, s));
          info.value = msg.info || {};
          ingest(msg.events);
          quietFor(400);
        } else if (msg.type === "event") {
          // Floods (e.g. iOS debug output) would animate every row; mute animation while events arrive back-to-back.
          const now = performance.now();
          if (now - lastEventAt < 150) quietFor(400);
          lastEventAt = now;
          if (paused[tabOf(msg.event) as TabId]) {
            queue.push(msg.event);
          } else {
            schedule(msg.event);
          }
        } else if (msg.type === "status") {
          if (msg.status.state === "removed") statusMap.delete(msg.status.id);
          else statusMap.set(msg.status.id, msg.status);
        } else if (msg.type === "clear") {
          dropScope(msg.scope);
        } else if (msg.type === "info") {
          info.value = msg.info;
        }
      };
      ws.onclose = () => {
        connDown.value = true;
        const wait = Math.min(1000 * 2 ** retry++, 8000);
        conn.value = `Agent disconnected — retrying in ${Math.round(wait / 1000)}s. Is \`npx buglens\` still running?`;
        setTimeout(connect, wait);
      };
    }
    connect();

    return {
      TABS,
      ICONS,
      FILTERS,
      LEVEL_LABEL,
      tab,
      isPaused,
      queuedHere,
      conn,
      connDown,
      animate,
      main,
      openIds,
      copied,
      copyCurl,
      copyText,
      isNet,
      activeFilter,
      rows,
      netRows,
      tabCounts,
      filterCounts,
      clearLabel,
      footer,
      emptyText,
      statusList,
      infoItems,
      filter,
      setTab,
      setFilter,
      toggle,
      togglePause,
      clearAll,
      onScroll,
      fmtTime,
      summarize,
      levelOf,
      netStatusClass,
      statusLabel,
      durationLabel,
      sizeLabel,
      urlParts,
      methodKey,
      NET_SECTIONS,
      sectionOf,
      setSection,
      sectionView,
      netSectionText,
      secCopyKey,
      sectionName,
    };
  },
}).mount("#app");
