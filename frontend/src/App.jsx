import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity, ArrowRight, Boxes, Check, CheckCircle2,
  ChevronDown, CircleHelp, Clock3, Cloud, Command, Database, ExternalLink,
  GitBranch, GitCommitHorizontal, Github, Layers3, LoaderCircle, LockKeyhole,
  Menu, MoreHorizontal, Play, RotateCcw, Search, Server, Settings2, ShieldCheck,
  Sparkles, Terminal, X, Zap
} from 'lucide-react';

const API = '/api';
const STAGES = [
  'Source Code Checkout', 'Dependency Installation', 'Code Quality', 'Automated Testing',
  'Build', 'Docker Image Creation', 'Deployment', 'Health Check'
];
const COMMANDS = [
  'help', 'pipeline run', 'pipeline status', 'pipeline logs', 'pipeline fail',
  'pipeline retry', 'deploy development', 'deploy staging', 'deploy production',
  'deployment history', 'rollback development', 'rollback staging',
  'rollback production', 'health', 'clear'
];
const NAVIGATION_ACTIONS = ['Overview', 'Pipeline', 'Deployments', 'Command center', 'Settings']
  .map((label) => ({ label: `Go to ${label}`, value: `navigate ${label}`, group: 'Navigation' }));

async function request(path, options = {}) {
  const response = await fetch(`${API}${path}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...options.headers }
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || `Request failed (${response.status})`);
  return body;
}

function StatusPill({ status }) {
  const value = (status || 'pending').toLowerCase();
  const styles = {
    success: 'border-mint/20 bg-mint/10 text-mint',
    running: 'border-violet/20 bg-violet/10 text-violet-200',
    failed: 'border-rose-400/20 bg-rose-400/10 text-rose-300',
    unavailable: 'border-rose-400/20 bg-rose-400/10 text-rose-300',
    skipped: 'border-white/10 bg-white/[.04] text-slate-500',
    pending: 'border-white/10 bg-white/[.04] text-slate-500',
    healthy: 'border-mint/20 bg-mint/10 text-mint'
  };
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[.13em] ${styles[value] || styles.pending}`}>
      {value === 'running' ? <LoaderCircle size={11} className="animate-spin" /> : <span className={`h-1.5 w-1.5 rounded-full ${value === 'success' || value === 'healthy' ? 'bg-mint' : value === 'failed' ? 'bg-rose-400' : value === 'running' ? 'bg-violet-300' : 'bg-slate-600'}`} />}
      {value}
    </span>
  );
}

function Card({ children, className = '', id }) {
  return <section id={id} className={`rounded-2xl border border-white/[.075] bg-panel/85 ${className}`}>{children}</section>;
}

function App() {
  const [pipeline, setPipeline] = useState(null);
  const [history, setHistory] = useState([]);
  const [deployments, setDeployments] = useState([]);
  const [health, setHealth] = useState(null);
  const [logs, setLogs] = useState([]);
  const [terminalEntries, setTerminalEntries] = useState([]);
  const [environment, setEnvironment] = useState('development');
  const [command, setCommand] = useState('');
  const [commandHistory, setCommandHistory] = useState([]);
  const [historyCursor, setHistoryCursor] = useState(-1);
  const [toast, setToast] = useState(null);
  const [busy, setBusy] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [activeNav, setActiveNav] = useState('Overview');
  const [showSettings, setShowSettings] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState('');
  const [selectedStage, setSelectedStage] = useState(null);
  const [deploymentEnvironment, setDeploymentEnvironment] = useState('all');
  const [deploymentStatus, setDeploymentStatus] = useState('all');
  const [showAllDeployments, setShowAllDeployments] = useState(false);
  const terminalRef = useRef(null);
  const paletteInputRef = useRef(null);
  const logRef = useRef(null);
  const terminalEntryId = useRef(0);
  const pipelineIdRef = useRef(null);

  const refresh = useCallback(async (silent = false) => {
    try {
      const [current, rows, deployRows, status] = await Promise.all([
        request('/pipelines'),
        request('/pipelines/history'),
        request('/deployments'),
        request('/health')
      ]);
      setPipeline(current);
      setHistory(rows);
      setDeployments(deployRows);
      setHealth(status);
      if (current) {
        const currentLogs = await request(`/pipelines/${current.id}/logs`);
        setLogs(currentLogs);
      }
      return true;
    } catch (error) {
      if (!silent) setToast({ type: 'error', message: `${error.message}. Is the backend running?` });
      return false;
    }
  }, []);

  useEffect(() => {
    let retryTimer;
    let cancelled = false;
    const loadDashboard = async (silent = false) => {
      const loaded = await refresh(silent);
      if (!loaded && !cancelled) {
        retryTimer = window.setTimeout(() => loadDashboard(true), 3000);
      }
    };
    loadDashboard();
    return () => {
      cancelled = true;
      window.clearTimeout(retryTimer);
    };
  }, [refresh]);

  useEffect(() => {
    pipelineIdRef.current = pipeline?.id || null;
  }, [pipeline?.id]);

  useEffect(() => {
    function handleShortcut(event) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setCommandPaletteOpen((open) => !open);
      }
      if (event.key === 'Escape') {
        setCommandPaletteOpen(false);
        setSelectedStage(null);
        setShowSettings(false);
      }
    }
    document.addEventListener('keydown', handleShortcut);
    return () => document.removeEventListener('keydown', handleShortcut);
  }, []);

  useEffect(() => {
    if (commandPaletteOpen) paletteInputRef.current?.focus();
    else setPaletteQuery('');
  }, [commandPaletteOpen]);

  useEffect(() => {
    const source = new EventSource(`${API}/events`);
    source.onmessage = (message) => {
      try {
        const event = JSON.parse(message.data);
        if (event.type !== 'log' || event.pipelineId !== pipelineIdRef.current) return;
        setLogs((current) => [...current.filter((entry) => entry.id !== event.id), event]);
      } catch {
        setToast({ type: 'error', message: 'Could not read a live pipeline event.' });
      }
    };
    return () => source.close();
  }, [refresh]);

  useEffect(() => {
    if (!pipeline || !['running'].includes(pipeline.status)) return undefined;
    const timer = window.setInterval(refresh, 1500);
    return () => window.clearInterval(timer);
  }, [pipeline?.id, pipeline?.status, refresh]);

  useEffect(() => {
    let wasUnavailable = false;
    const timer = window.setInterval(async () => {
      try {
        const status = await request('/health');
        if (wasUnavailable) await refresh(true);
        wasUnavailable = false;
        setHealth(status);
      } catch {
        wasUnavailable = true;
        setHealth(null);
      }
    }, 15000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = window.setTimeout(() => setToast(null), 4200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [logs]);

  const metrics = useMemo(() => {
    const total = history.length;
    const successful = history.filter((item) => item.status === 'success').length;
    const failed = history.filter((item) => item.status === 'failed').length;
    const rate = total ? Math.round((successful / total) * 100) : 0;
    const lastWeek = deployments.filter((item) => Date.now() - new Date(item.createdAt).getTime() < 7 * 86400000).length;
    return { total, successful, failed, rate, lastWeek };
  }, [history, deployments]);

  const notify = (type, message) => setToast({ type, message });

  async function launchPipeline(simulateFailure = false, target = environment) {
    if (simulateFailure && !window.confirm('Start the controlled demo failure? The automated test stage will fail, and later stages will be skipped.')) return;
    setBusy(true);
    try {
      const result = await request(simulateFailure ? '/pipelines/fail' : '/pipelines', {
        method: 'POST',
        body: JSON.stringify({ target })
      });
      setPipeline(result);
      setLogs([]);
      notify('success', simulateFailure ? 'Failure demo started — watch the test stage.' : `Pipeline started for ${target}.`);
      refresh();
    } catch (error) {
      notify('error', error.message);
    } finally {
      setBusy(false);
    }
  }

  async function retryPipeline() {
    setBusy(true);
    try {
      const result = await request('/pipelines/retry', { method: 'POST', body: '{}' });
      setPipeline(result);
      setLogs([]);
      notify('success', 'Retry started with the controlled failure disabled.');
      refresh();
    } catch (error) { notify('error', error.message); }
    finally { setBusy(false); }
  }

  async function showPipelineRun(id) {
    try {
      const [selectedPipeline, selectedLogs] = await Promise.all([
        request(`/pipelines/${id}`),
        request(`/pipelines/${id}/logs`)
      ]);
      setPipeline(selectedPipeline);
      setLogs(selectedLogs);
      scrollTo('Pipeline');
      notify('success', `Loaded pipeline ${selectedPipeline.id}.`);
    } catch (error) {
      notify('error', error.message);
    }
  }

  async function doRollback(target = environment) {
    if (!window.confirm(`Roll back ${target} to the previous successful deployment?`)) return;
    try {
      const result = await request('/rollback', { method: 'POST', body: JSON.stringify({ environment: target }) });
      notify('success', `${target} restored to ${result.version}.`);
      refresh();
    } catch (error) { notify('error', error.message); }
  }

  async function runCommand(input = command) {
    const text = input.trim();
    if (!text) return;
    setCommandHistory((current) => [text, ...current.filter((item) => item !== text)].slice(0, 30));
    setHistoryCursor(-1);
    setCommand('');
    setTerminalEntries((current) => [...current, { id: ++terminalEntryId.current, type: 'command', text }].slice(-30));
    if (text.toLowerCase() === 'clear') {
      setLogs([]);
      setTerminalEntries([]);
      return;
    }
    try {
      const result = await request('/commands', { method: 'POST', body: JSON.stringify({ command: text, target: environment }) });
      if (result.data?.stages) setPipeline(result.data);
      setTerminalEntries((current) => [...current, { id: ++terminalEntryId.current, type: 'response', text: result.output }].slice(-30));
      notify('success', result.output);
      await refresh();
    } catch (error) {
      setTerminalEntries((current) => [...current, { id: ++terminalEntryId.current, type: 'error', text: error.message }].slice(-30));
      notify('error', error.message);
    }
  }

  function onTerminalKey(event) {
    if (event.key === 'Enter') {
      event.preventDefault();
      runCommand();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      const next = Math.min(historyCursor + 1, commandHistory.length - 1);
      setHistoryCursor(next);
      if (commandHistory[next]) setCommand(commandHistory[next]);
    } else if (event.key === 'ArrowDown' && historyCursor >= 0) {
      event.preventDefault();
      const next = historyCursor - 1;
      setHistoryCursor(next);
      setCommand(next >= 0 ? commandHistory[next] : '');
    } else if (event.key === 'Tab') {
      const match = COMMANDS.find((item) => item.startsWith(command.toLowerCase()));
      if (match) { event.preventDefault(); setCommand(match); }
    }
  }

  function scrollTo(label) {
    setActiveNav(label);
    setSidebarOpen(false);
    if (label === 'Settings') { setShowSettings(true); return; }
    document.getElementById(label === 'Overview' ? 'overview' : label === 'Deployments' ? 'deployments' : label === 'Pipeline' ? 'pipeline' : 'command-center')?.scrollIntoView({ behavior: 'smooth' });
  }

  const activeStage = pipeline?.stages?.find((stage) => stage.status === 'running')?.name || pipeline?.current_stage;
  const progress = pipeline?.stages?.length ? Math.round((pipeline.stages.filter((stage) => stage.status === 'success').length / pipeline.stages.length) * 100) : 0;
  const currentVersion = deployments.find((item) => item.environment === environment && item.status === 'success')?.version || '—';
  const previousVersion = deployments.find((item) => item.environment === environment && item.status === 'success' && item.version !== currentVersion)?.version || '—';
  const stageIcons = [GitBranch, Boxes, ShieldCheck, CheckCircle2, Layers3, Boxes, Cloud, Activity];
  const selectedStageRecord = pipeline?.stages?.find((stage) => stage.name === selectedStage);
  const selectedStageLogs = logs.filter((entry) => entry.stage === selectedStage);
  const visibleDeployments = deployments
    .filter((item) => deploymentEnvironment === 'all' || item.environment === deploymentEnvironment)
    .filter((item) => deploymentStatus === 'all' || item.status === deploymentStatus)
    .slice(0, showAllDeployments ? 50 : 5);
  const paletteItems = [
    ...COMMANDS.map((label) => ({ label, value: label, group: 'Commands' })),
    ...NAVIGATION_ACTIONS
  ].filter((item) => item.label.toLowerCase().includes(paletteQuery.trim().toLowerCase()));
  const activityRuns = history.slice(0, 14).reverse().map((item) => {
    const started = Date.parse(item.started_at);
    const completed = item.completed_at ? Date.parse(item.completed_at) : Date.now();
    return {
      ...item,
      durationMs: Number.isFinite(started) && Number.isFinite(completed)
        ? Math.max(0, completed - started)
        : 0
    };
  });
  const longestBuildMs = Math.max(0, ...activityRuns.map((item) => item.durationMs));

  function choosePaletteCommand(value) {
    setCommandPaletteOpen(false);
    if (value.startsWith('navigate ')) {
      scrollTo(value.slice('navigate '.length));
      return;
    }
    runCommand(value);
  }

  return (
    <div className="min-h-screen bg-canvas text-slate-200">
      <div className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute -left-48 top-[-10rem] h-[34rem] w-[34rem] rounded-full bg-violet/10 blur-[130px]" />
        <div className="absolute right-[-10rem] top-[23rem] h-[32rem] w-[32rem] rounded-full bg-mint/[.055] blur-[120px]" />
      </div>
      <div className="relative mx-auto flex min-h-screen max-w-[1680px]">
        {sidebarOpen && <button aria-label="Close navigation" className="fixed inset-0 z-30 bg-black/70 lg:hidden" onClick={() => setSidebarOpen(false)} />}
        <aside className={`fixed inset-y-0 left-0 z-40 flex w-[250px] flex-col border-r border-white/[.07] bg-[#0b0f16] px-4 py-5 transition-transform duration-300 lg:sticky lg:top-0 lg:h-screen lg:translate-x-0 ${sidebarOpen ? 'translate-x-0' : '-translate-x-full'}`}>
          <div className="flex items-center justify-between px-2">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-mint/90 to-emerald-700 text-[#06120e] shadow-glow"><Command size={19} /></div>
              <div><p className="text-sm font-bold tracking-tight text-white">autodeploy<span className="text-mint">.</span></p><p className="mt-0.5 text-[10px] uppercase tracking-[.18em] text-slate-500">Control plane</p></div>
            </div>
            <button className="text-slate-500 lg:hidden" onClick={() => setSidebarOpen(false)}><X size={18} /></button>
          </div>

          <div className="mt-9 px-2 text-[10px] font-semibold uppercase tracking-[.18em] text-slate-600">Workspace</div>
          <button onClick={() => setShowSettings(true)} title="View project information" className="mt-3 flex items-center gap-3 rounded-xl border border-white/[.07] bg-white/[.035] p-3 text-left">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-violet/15 text-violet-200"><Boxes size={16} /></div>
            <span className="min-w-0 flex-1"><span className="block truncate text-xs font-medium text-slate-200">web-app</span><span className="mt-1 block text-[10px] text-slate-500">student / project</span></span>
            <ChevronDown size={14} className="text-slate-600" />
          </button>

          <div className="mt-8 px-2 text-[10px] font-semibold uppercase tracking-[.18em] text-slate-600">Monitor</div>
          <nav className="mt-3 space-y-1">
            {[
              ['Overview', Activity], ['Pipeline', GitBranch], ['Deployments', Cloud], ['Command center', Terminal], ['Settings', Settings2]
            ].map(([label, Icon]) => (
              <button key={label} onClick={() => scrollTo(label)} className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-xs transition ${activeNav === label ? 'bg-mint/[.09] font-medium text-mint' : 'text-slate-500 hover:bg-white/[.04] hover:text-slate-200'}`}>
                <Icon size={16} strokeWidth={1.8} />{label}
                {label === 'Pipeline' && pipeline?.status === 'running' && <span className="ml-auto h-1.5 w-1.5 animate-pulse rounded-full bg-violet-300" />}
              </button>
            ))}
          </nav>

          <div className="mt-auto rounded-xl border border-white/[.07] bg-white/[.025] p-3.5">
            <div className="flex items-center justify-between"><span className="text-[10px] font-semibold uppercase tracking-[.14em] text-slate-500">API status</span><span className={`relative flex h-2 w-2 rounded-full ${health ? 'bg-mint' : 'bg-rose-300'}`}>{health && <span className="absolute inset-0 animate-ping rounded-full bg-mint opacity-40" />}</span></div>
          <div className={`mt-2 flex items-center gap-2 text-xs ${health ? 'text-slate-300' : 'text-rose-300'}`}><Server size={13} className={health ? 'text-mint' : 'text-rose-300'} /> Local backend {health ? 'connected' : 'unavailable'}</div>
            <div className="mt-2 flex items-center justify-between text-[10px] text-slate-600"><span>SQLite · Express</span><span>v1.0.0</span></div>
          </div>
        </aside>

        <main className="min-w-0 flex-1 px-4 pb-10 sm:px-7 lg:px-10">
          <header className="sticky top-0 z-20 -mx-4 flex h-[68px] items-center justify-between border-b border-white/[.07] bg-canvas/85 px-4 backdrop-blur-xl sm:-mx-7 sm:px-7 lg:-mx-10 lg:px-10">
            <div className="flex items-center gap-3">
              <button aria-label="Open navigation" className="text-slate-400 lg:hidden" onClick={() => setSidebarOpen(true)}><Menu size={19} /></button>
              <div className="hidden items-center gap-2 text-xs text-slate-500 sm:flex"><span>Projects</span><span className="text-slate-700">/</span><span className="text-slate-300">web-app</span><span className="text-slate-700">/</span><span className="text-mint">Overview</span></div>
              <div className="sm:hidden text-sm font-semibold text-white">AutoDeploy <span className="text-mint">/</span> Overview</div>
            </div>
            <div className="flex items-center gap-2 sm:gap-3">
              <button onClick={() => setCommandPaletteOpen(true)} className="hidden items-center gap-2 rounded-lg border border-white/[.07] bg-white/[.025] px-2.5 py-1.5 text-[10px] text-slate-500 transition hover:border-mint/20 hover:text-slate-200 md:flex"><Search size={12} /> Quick find <kbd className="ml-3 rounded border border-white/10 px-1 py-0.5 font-mono text-[9px] text-slate-600">⌘ K</kbd></button>
              <button onClick={refresh} className="rounded-lg border border-white/[.07] p-2 text-slate-500 transition hover:text-white" title="Refresh dashboard"><RotateCcw size={14} /></button>
              <div className="h-7 w-px bg-white/[.08]" />
              <div className="flex h-8 w-8 items-center justify-center rounded-full border border-mint/20 bg-mint/10 text-[10px] font-semibold text-mint">AD</div>
            </div>
          </header>

          <div className="mx-auto max-w-[1340px]">
            <section id="overview" className="flex flex-col justify-between gap-5 pb-7 pt-8 md:flex-row md:items-end md:pt-10">
              <div>
                <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-mint/15 bg-mint/[.06] px-2.5 py-1 text-[10px] font-medium uppercase tracking-[.15em] text-mint"><Sparkles size={11} /> CI/CD workspace</div>
                <h1 className="text-2xl font-semibold tracking-[-.04em] text-white sm:text-[30px]">Pipeline control</h1>
                <p className="mt-2 text-xs text-slate-500 sm:text-sm">Monitor builds, deployments, and application health in one place.</p>
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                <label className="flex items-center gap-2 rounded-lg border border-white/[.09] bg-panel px-3 py-2 text-xs text-slate-300">
                  <span className="text-slate-600">ENV</span>
                  <select value={environment} onChange={(event) => setEnvironment(event.target.value)} className="bg-transparent font-medium capitalize text-slate-200 outline-none">
                    {['development', 'staging', 'production'].map((value) => <option className="bg-panel" key={value} value={value}>{value}</option>)}
                  </select>
                </label>
                <button disabled={busy || pipeline?.status === 'running'} onClick={() => launchPipeline()} className="inline-flex items-center gap-2 rounded-lg bg-mint px-3.5 py-2 text-xs font-semibold text-[#06120e] shadow-glow transition hover:bg-emerald-300 disabled:cursor-not-allowed disabled:opacity-50"><Play size={13} fill="currentColor" /> Run pipeline</button>
                <button onClick={() => launchPipeline(true)} className="rounded-lg border border-white/[.09] bg-white/[.025] px-3 py-2 text-xs text-slate-400 transition hover:border-rose-400/30 hover:text-rose-300">Simulate failure</button>
              </div>
            </section>

            <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <Metric title="Total builds" value={metrics.total} caption="Recorded pipeline runs" icon={GitCommitHorizontal} color="violet" trend={metrics.total ? `${metrics.total} runs` : 'Ready for first run'} />
              <Metric title="Successful builds" value={metrics.successful} caption="Completed without errors" icon={CheckCircle2} color="mint" trend={metrics.total ? `${metrics.rate}% success rate` : 'No build data yet'} />
              <Metric title="Failed builds" value={metrics.failed} caption="Stopped at the first failure" icon={Activity} color="rose" trend={metrics.failed ? 'Review pipeline logs' : 'All clear'} />
              <Metric title="Deployments / 7d" value={metrics.lastWeek} caption="Local environment releases" icon={Cloud} color="blue" trend={`${metrics.rate}% overall success`} />
            </section>

            <section className="mt-5 grid gap-4 xl:grid-cols-[minmax(0,1.65fr)_minmax(300px,.8fr)]">
              <Card id="pipeline" className="overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[.06] px-5 py-4 sm:px-6">
                  <div><div className="flex items-center gap-2"><h2 className="text-sm font-semibold text-white">Pipeline workflow</h2><span className="rounded border border-white/[.08] px-1.5 py-0.5 font-mono text-[9px] text-slate-500">8 STAGES</span></div><p className="mt-1 text-[11px] text-slate-500">{pipeline ? `Run ${pipeline.id} · ${pipeline.target}` : 'Your automated delivery path, at a glance'}</p></div>
                  <div className="flex items-center gap-2"><StatusPill status={pipeline?.status || 'pending'} />{pipeline?.status === 'failed' && <button onClick={retryPipeline} className="rounded-md border border-violet/20 bg-violet/10 px-2.5 py-1.5 text-[10px] font-medium text-violet-200 hover:bg-violet/20"><RotateCcw size={11} className="mr-1 inline" />Retry</button>}</div>
                </div>
                <div className="px-5 py-5 sm:px-6">
                  <div className="mb-5 flex items-center justify-between text-[10px] text-slate-500"><span>{activeStage ? `Currently running · ${activeStage}` : pipeline?.status === 'failed' ? `Failed · ${pipeline.current_stage}` : pipeline?.status === 'success' ? 'All stages completed' : 'Waiting for a pipeline run'}</span><span>{progress}%</span></div>
                  {pipeline && (pipeline.passed_tests > 0 || pipeline.failed_tests > 0) && <p className="mb-3 text-[10px] text-slate-500">Automated tests: <span className="text-mint">{pipeline.passed_tests} passed</span><span className="px-1.5">·</span><span className={pipeline.failed_tests ? 'text-rose-300' : 'text-slate-400'}>{pipeline.failed_tests} failed</span></p>}
                  <div className="mb-6 h-1 overflow-hidden rounded-full bg-white/[.06]"><div className="h-full rounded-full bg-gradient-to-r from-mint to-violet transition-all duration-700" style={{ width: `${progress}%` }} /></div>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {STAGES.map((stage, index) => {
                      const record = pipeline?.stages?.find((item) => item.name === stage);
                      const state = record?.status || 'pending';
                      const Icon = stageIcons[index];
                      return <button key={stage} onClick={() => setSelectedStage(stage)} title={`View ${stage} details and logs`} className={`group rounded-xl border p-3 text-left transition hover:-translate-y-0.5 hover:border-white/20 focus:outline-none focus:ring-1 focus:ring-mint/40 ${state === 'running' ? 'border-violet/30 bg-violet/[.07]' : state === 'success' ? 'border-mint/15 bg-mint/[.035]' : state === 'failed' ? 'border-rose-400/25 bg-rose-400/[.05]' : 'border-white/[.06] bg-white/[.018]'}`}>
                        <div className="flex items-center justify-between"><span className={`flex h-7 w-7 items-center justify-center rounded-lg ${state === 'success' ? 'bg-mint/10 text-mint' : state === 'running' ? 'bg-violet/15 text-violet-200' : state === 'failed' ? 'bg-rose-400/10 text-rose-300' : 'bg-white/[.04] text-slate-600'}`}>{state === 'running' ? <LoaderCircle size={14} className="animate-spin" /> : state === 'success' ? <Check size={14} /> : <Icon size={14} />}</span><span className="text-[9px] uppercase tracking-wider text-slate-600">{state === 'success' && record?.durationMs != null ? `${record.durationMs}ms` : `0${index + 1}`}</span></div>
                        <p className="mt-3 min-h-[30px] text-[10px] font-medium leading-[1.45] text-slate-300">{stage}</p>
                        <div className="mt-2"><StatusPill status={state} /></div>
                        <span className="mt-2 block text-[9px] text-slate-600 transition group-hover:text-slate-300">View details ↗</span>
                      </button>;
                    })}
                  </div>
                  {pipeline?.failure_reason && <div className="mt-4 rounded-lg border border-rose-400/15 bg-rose-400/[.045] p-3 text-[11px] text-rose-200"><span className="font-semibold">Failure detail:</span> {pipeline.failure_reason}<p className="mt-1 text-rose-200/70">Fix the reported issue, then use Retry. Later stages are skipped automatically.</p></div>}
                </div>
              </Card>

              <Card className="flex flex-col">
                <div className="flex items-start justify-between border-b border-white/[.06] px-5 py-4">
                  <div><h2 className="text-sm font-semibold text-white">Application health</h2><p className="mt-1 text-[11px] text-slate-500">Local API & deployment monitor</p></div><Activity size={16} className="text-mint" />
                </div>
                <div className="flex flex-1 flex-col p-5">
                  <div className="flex items-center gap-3 rounded-xl border border-mint/15 bg-mint/[.045] p-3.5">
                    <div className={`relative flex h-9 w-9 items-center justify-center rounded-full ${health ? 'bg-mint/10 text-mint' : 'bg-rose-400/10 text-rose-300'}`}>{health && <span className="absolute inset-0 animate-ping rounded-full border border-mint/20" />}<CheckCircle2 size={17} /></div>
                    <div className="flex-1"><p className="text-xs font-medium text-white">{health ? 'All systems operational' : 'API unavailable'}</p><p className="mt-1 text-[10px] text-slate-500">{health ? 'API responded just now' : 'Waiting for backend connection'}</p></div><StatusPill status={health?.status || 'unavailable'} />
                  </div>
                  <div className="mt-4 grid grid-cols-2 gap-2.5">
                    <HealthDatum label="Backend uptime" value={health ? formatUptime(health.uptimeSeconds) : '—'} icon={Clock3} />
                    <HealthDatum label="Deployment" value={health?.deploymentVersion || 'local'} icon={GitBranch} />
                    <HealthDatum label="Database" value="SQLite · online" icon={Database} />
                    <HealthDatum label="API latency" value="live" icon={Zap} />
                  </div>
                  <div className="mt-auto pt-5">
                    <div className="flex items-center justify-between text-[10px]"><span className="text-slate-500">Last successful deploy</span><span className="font-mono text-slate-300">{health?.lastSuccessfulDeployment?.version || 'No deploy yet'}</span></div>
                    <div className="mt-3 flex items-center justify-between rounded-lg border border-white/[.06] bg-white/[.02] px-3 py-2.5"><div><p className="text-[10px] text-slate-500">Environment</p><p className="mt-1 text-xs capitalize text-slate-200">{environment}</p></div><span className="font-mono text-[10px] text-mint">:{environment === 'development' ? '8080' : environment === 'staging' ? '8081' : '8082'}</span></div>
                  </div>
                </div>
              </Card>
            </section>

            <section className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,1.35fr)_minmax(340px,1fr)]">
              <Card id="command-center" className="overflow-hidden">
                <div className="flex items-center justify-between border-b border-white/[.06] px-5 py-4">
                  <div className="flex items-center gap-2"><div className="flex h-7 w-7 items-center justify-center rounded-lg bg-violet/10 text-violet-200"><Terminal size={14} /></div><div><h2 className="text-sm font-semibold text-white">Command center</h2><p className="mt-0.5 text-[10px] text-slate-500">Backend-powered pipeline operations</p></div></div>
                  <button onClick={() => { setLogs([]); setTerminalEntries([]); }} className="text-[10px] text-slate-600 transition hover:text-slate-300">Clear output</button>
                </div>
                <div className="bg-[#090c12] px-4 py-4 font-mono text-[10px] sm:px-5">
                  <div className="mb-3 flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-rose-400/70" /><span className="h-2 w-2 rounded-full bg-amber-300/70" /><span className="h-2 w-2 rounded-full bg-mint/70" /><span className="ml-2 text-[9px] text-slate-600">autodeploy — bash</span></div>
                  <div className="h-[190px] space-y-2 overflow-y-auto pr-1" ref={logRef}>
                    <div className="text-slate-600"><span className="text-mint/70">➜</span> Welcome to AutoDeploy. Type <span className="text-violet-200">help</span> to see available commands.</div>
                    {terminalEntries.map((entry) => <div key={entry.id} className={`leading-relaxed ${entry.type === 'command' ? 'text-slate-300' : entry.type === 'error' ? 'text-rose-300' : 'text-violet-200'}`}><span className={entry.type === 'command' ? 'text-mint/70' : 'text-slate-700'}>{entry.type === 'command' ? '❯' : '↳'}</span> {entry.text}</div>)}
                    {logs.slice(-60).map((entry, index) => <div key={entry.id || `${entry.timestamp}-${index}`} className="flex gap-2 leading-relaxed"><span className="shrink-0 text-slate-700">{formatTime(entry.timestamp)}</span><span className={entry.severity === 'error' ? 'text-rose-300' : entry.severity === 'warn' ? 'text-amber-200' : 'text-slate-400'}><span className="text-violet-300">[{entry.stage}]</span> {entry.message}</span></div>)}
                  </div>
                  <form onSubmit={(event) => { event.preventDefault(); runCommand(); }} className="mt-3 flex items-center gap-2 border-t border-white/[.06] pt-3">
                    <span className="text-mint">❯</span>
                    <input ref={terminalRef} value={command} onChange={(event) => setCommand(event.target.value)} onKeyDown={onTerminalKey} list="command-suggestions" placeholder="Type a command… (Tab to autocomplete)" className="min-w-0 flex-1 bg-transparent text-xs text-slate-200 outline-none placeholder:text-slate-700" autoComplete="off" />
                    <datalist id="command-suggestions">{COMMANDS.map((item) => <option key={item} value={item} />)}</datalist>
                    <button className="rounded-md border border-white/[.08] px-2 py-1 text-[9px] text-slate-500 hover:text-mint">ENTER</button>
                  </form>
                </div>
                <div className="flex flex-wrap gap-1.5 border-t border-white/[.06] px-4 py-3 sm:px-5">
                  {['pipeline run', 'pipeline status', 'pipeline logs', 'health'].map((item) => <button key={item} onClick={() => runCommand(item)} className="rounded-md border border-white/[.07] bg-white/[.02] px-2 py-1 text-[9px] font-mono text-slate-500 transition hover:border-mint/20 hover:text-mint">{item}</button>)}
                  <button onClick={() => setCommandPaletteOpen(true)} className="ml-auto flex items-center gap-1 text-[9px] text-slate-600 hover:text-slate-300"><CircleHelp size={11} /> More commands</button>
                </div>
              </Card>

              <Card id="deployments" className="overflow-hidden">
                <div className="border-b border-white/[.06] px-5 py-4">
                <div className="flex items-start justify-between gap-3">
                  <div><h2 className="text-sm font-semibold text-white">Deployment history</h2><p className="mt-1 text-[10px] text-slate-500">{visibleDeployments.length} matching local release{visibleDeployments.length === 1 ? '' : 's'}</p></div>
                  <button onClick={() => setShowAllDeployments((value) => !value)} className="shrink-0 text-[10px] text-mint">{showAllDeployments ? 'Show recent' : 'View all'} <ArrowRight size={11} className="ml-1 inline" /></button>
                </div>
                <div className="mt-3 flex gap-2">
                  <label className="sr-only" htmlFor="deployment-environment-filter">Filter deployments by environment</label>
                  <select id="deployment-environment-filter" value={deploymentEnvironment} onChange={(event) => setDeploymentEnvironment(event.target.value)} className="min-w-0 flex-1 rounded-md border border-white/[.07] bg-[#0b1017] px-2 py-1.5 text-[10px] capitalize text-slate-300 outline-none focus:border-mint/30">
                    {['all', 'development', 'staging', 'production'].map((value) => <option key={value} value={value}>{value === 'all' ? 'All environments' : value}</option>)}
                  </select>
                  <label className="sr-only" htmlFor="deployment-status-filter">Filter deployments by status</label>
                  <select id="deployment-status-filter" value={deploymentStatus} onChange={(event) => setDeploymentStatus(event.target.value)} className="min-w-0 flex-1 rounded-md border border-white/[.07] bg-[#0b1017] px-2 py-1.5 text-[10px] capitalize text-slate-300 outline-none focus:border-mint/30">
                    {['all', 'success', 'failed', 'deploying'].map((value) => <option key={value} value={value}>{value === 'all' ? 'All statuses' : value}</option>)}
                  </select>
                </div>
                </div>
                <div className="divide-y divide-white/[.045]">
                {visibleDeployments.map((item) => <div key={item.id} className="flex items-center gap-3 px-5 py-3">
                    <div className={`flex h-8 w-8 items-center justify-center rounded-lg ${item.status === 'success' ? 'bg-mint/10 text-mint' : item.status === 'failed' ? 'bg-rose-400/10 text-rose-300' : 'bg-violet/10 text-violet-200'}`}>{item.status === 'success' ? <Check size={14} /> : item.status === 'failed' ? <X size={14} /> : <LoaderCircle size={14} />}</div>
                    <div className="min-w-0 flex-1"><p className="truncate font-mono text-[10px] text-slate-300">{item.version}</p><p className="mt-1 text-[9px] capitalize text-slate-600">{item.environment} · {formatDate(item.createdAt)}</p></div>
                    <StatusPill status={item.status} />
                  </div>)}
                  {!visibleDeployments.length && <div className="px-5 py-8 text-center"><div className="mx-auto flex h-9 w-9 items-center justify-center rounded-full bg-white/[.04] text-slate-600"><Cloud size={16} /></div><p className="mt-3 text-xs text-slate-400">{deployments.length ? 'No deployments match these filters' : 'No deployments yet'}</p><p className="mt-1 text-[10px] text-slate-600">{deployments.length ? 'Try another environment or status.' : 'Run a pipeline to create your first release.'}</p></div>}
                </div>
                <div className="border-t border-white/[.06] p-4">
                  <div className="mb-3 flex items-center justify-between"><span className="text-[10px] uppercase tracking-[.12em] text-slate-500">Rollback manager</span><RotateCcw size={13} className="text-slate-600" /></div>
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-white/[.06] bg-white/[.02] p-2.5">
                    <div className="min-w-0"><p className="text-[9px] text-slate-600">Current <span className="ml-1 truncate font-mono text-slate-300">{currentVersion}</span></p><p className="mt-1 text-[9px] text-slate-600">Previous <span className="ml-1 truncate font-mono text-slate-400">{previousVersion}</span></p></div>
                    <button disabled={previousVersion === '—'} onClick={() => doRollback()} className="shrink-0 rounded-md border border-white/[.08] px-2.5 py-1.5 text-[9px] text-slate-400 transition hover:border-amber-300/25 hover:text-amber-200 disabled:cursor-not-allowed disabled:opacity-40"><RotateCcw size={10} className="mr-1 inline" />Rollback</button>
                  </div>
                </div>
              </Card>
            </section>

            <section className="mt-4 grid gap-4 lg:grid-cols-[1.15fr_.85fr]">
              <Card className="overflow-hidden">
                <div className="flex items-center justify-between border-b border-white/[.06] px-5 py-4"><div><h2 className="text-sm font-semibold text-white">Build activity</h2><p className="mt-1 text-[10px] text-slate-500">Select a run · bar height shows duration</p></div><span className="rounded-md border border-white/[.07] px-2 py-1 text-[9px] text-slate-500">LATEST {activityRuns.length}</span></div>
                {activityRuns.length ? <div className="flex items-end gap-2 px-5 pb-4 pt-5">
                  {activityRuns.map((item) => {
                    const height = longestBuildMs ? Math.max(12, Math.round((item.durationMs / longestBuildMs) * 100)) : 12;
                    const color = item.status === 'failed' ? 'from-rose-400/30 to-rose-400/80' : item.status === 'success' ? 'from-mint/20 to-mint/80' : 'from-violet/20 to-violet/80';
                    return <button key={item.id} type="button" onClick={() => showPipelineRun(item.id)} title={`Run ${item.id}: ${item.status}, ${formatDuration(item.durationMs)}. Click to inspect.`} aria-label={`Open ${item.status} pipeline ${item.id}, duration ${formatDuration(item.durationMs)}`} className="group relative flex min-w-0 flex-1 flex-col items-center gap-2 rounded-sm focus:outline-none focus:ring-1 focus:ring-mint/50"><span className="flex h-[92px] w-full items-end"><span className={`w-full rounded-t-sm bg-gradient-to-t ${color} transition-all group-hover:brightness-125`} style={{ height: `${height}%` }} /></span><span className={`h-1 w-1 rounded-full ${item.status === 'success' ? 'bg-mint' : item.status === 'failed' ? 'bg-rose-400' : 'bg-violet-300'}`} /><span className="pointer-events-none absolute bottom-8 hidden whitespace-nowrap rounded bg-[#1c2430] px-2 py-1 text-[9px] text-white group-hover:block">{item.status} · {formatDuration(item.durationMs)}</span></button>;
                  })}
                </div> : <div className="flex h-[145px] items-center justify-center px-5 text-center text-xs text-slate-500">Run a pipeline to populate activity with real build durations.</div>}
                <div className="flex items-center justify-center gap-5 border-t border-white/[.05] py-3 text-[9px] text-slate-500"><span><i className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-mint" />Success</span><span><i className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-rose-400" />Failed</span><span><i className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-slate-600" />No run</span></div>
              </Card>
              <Card className="p-5">
                <div className="flex items-center justify-between"><div><h2 className="text-sm font-semibold text-white">Runtime stack</h2><p className="mt-1 text-[10px] text-slate-500">Services powering this workspace</p></div><MoreHorizontal size={17} className="text-slate-600" /></div>
                <div className="mt-4 space-y-2">
                  {[
                    [Server, 'Express API', 'localhost:3001', 'healthy', 'text-blue-300'],
                    [Layers3, 'React / Vite', 'localhost:5173', 'connected', 'text-violet-200'],
                    [Database, 'SQLite', 'persistent local storage', 'online', 'text-mint'],
                    [Boxes, 'Docker Engine', 'deployment target', 'on demand', 'text-amber-200']
                  ].map(([Icon, name, detail, status, color]) => <div key={name} className="flex items-center gap-3 rounded-lg border border-white/[.05] bg-white/[.018] px-3 py-2.5"><Icon size={14} className={color} /><div className="min-w-0 flex-1"><p className="text-[10px] text-slate-300">{name}</p><p className="mt-0.5 truncate text-[9px] text-slate-600">{detail}</p></div><span className="text-[9px] text-slate-500">{status}</span></div>)}
                </div>
                <div className="mt-4 flex items-center gap-2 rounded-lg border border-violet/10 bg-violet/[.04] p-2.5 text-[9px] leading-relaxed text-slate-400"><LockKeyhole size={13} className="shrink-0 text-violet-200" /> Local-first setup. No cloud credentials are stored or required.</div>
              </Card>
            </section>

            <footer className="mt-7 flex flex-wrap items-center justify-between gap-3 border-t border-white/[.06] pt-4 text-[9px] text-slate-600"><span>AutoDeploy · Academic CI/CD demonstrator</span><span className="flex items-center gap-3"><span>Built for local Docker deployments</span><a href="https://github.com/" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:text-slate-300"><Github size={12} /> GitHub <ExternalLink size={9} /></a></span></footer>
          </div>
        </main>
      </div>

      {commandPaletteOpen && <div className="fixed inset-0 z-[70] flex items-start justify-center bg-black/65 px-4 pt-[12vh] backdrop-blur-sm" onClick={() => setCommandPaletteOpen(false)}><div role="dialog" aria-modal="true" aria-label="Quick command palette" className="w-full max-w-xl overflow-hidden rounded-2xl border border-white/10 bg-[#10151e] shadow-2xl shadow-black/60" onClick={(event) => event.stopPropagation()}><div className="flex items-center gap-3 border-b border-white/[.07] px-4"><Search size={16} className="text-slate-500" /><input ref={paletteInputRef} value={paletteQuery} onChange={(event) => setPaletteQuery(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && paletteItems[0]) choosePaletteCommand(paletteItems[0].value); }} placeholder="Search commands and dashboard sections..." className="h-14 min-w-0 flex-1 bg-transparent text-sm text-white outline-none placeholder:text-slate-600" /><kbd className="rounded border border-white/10 px-1.5 py-1 text-[9px] text-slate-600">ESC</kbd></div><div className="max-h-[55vh] overflow-y-auto p-2">{paletteItems.length ? paletteItems.map((item) => <button key={item.value} onClick={() => choosePaletteCommand(item.value)} className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left transition hover:bg-white/[.06] focus:bg-white/[.06] focus:outline-none"><span className="flex h-7 w-7 items-center justify-center rounded-md bg-violet/10 text-violet-200">{item.group === 'Commands' ? <Terminal size={14} /> : <ArrowRight size={14} />}</span><span className="flex-1 font-mono text-xs text-slate-200">{item.label}</span><span className="text-[9px] uppercase tracking-wider text-slate-600">{item.group}</span></button>) : <p className="px-3 py-8 text-center text-xs text-slate-500">No matching actions. Try “pipeline” or “deploy”.</p>}</div><div className="flex items-center justify-between border-t border-white/[.06] px-4 py-2.5 text-[9px] text-slate-600"><span>Choose an action · Enter to run first match</span><span>Ctrl K / ⌘ K</span></div></div></div>}
      {selectedStage && <div className="fixed inset-0 z-[65] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm" onClick={() => setSelectedStage(null)}><div role="dialog" aria-modal="true" aria-label={`${selectedStage} details`} className="w-full max-w-xl overflow-hidden rounded-2xl border border-white/10 bg-[#111720] shadow-2xl" onClick={(event) => event.stopPropagation()}><div className="flex items-start justify-between border-b border-white/[.07] p-5"><div><span className="text-[10px] uppercase tracking-[.16em] text-slate-500">Pipeline stage</span><h2 className="mt-1 text-base font-semibold text-white">{selectedStage}</h2><p className="mt-1 text-[10px] text-slate-500">{pipeline ? `Run ${pipeline.id} · ${pipeline.target}` : 'No pipeline run selected'}</p></div><div className="flex items-center gap-3"><StatusPill status={selectedStageRecord?.status || 'pending'} /><button aria-label="Close stage details" onClick={() => setSelectedStage(null)} className="text-slate-500 hover:text-white"><X size={17} /></button></div></div><div className="space-y-4 p-5"><div className="grid grid-cols-2 gap-3"><HealthDatum label="Stage status" value={selectedStageRecord?.status || 'Not started'} icon={Activity} /><HealthDatum label="Duration" value={selectedStageRecord?.durationMs != null ? `${selectedStageRecord.durationMs} ms` : '—'} icon={Clock3} /></div>{selectedStageRecord?.error && <div className="rounded-lg border border-rose-400/20 bg-rose-400/[.06] p-3 text-xs leading-relaxed text-rose-200">{selectedStageRecord.error}</div>}<div><div className="mb-2 flex items-center justify-between"><h3 className="text-[10px] font-semibold uppercase tracking-[.13em] text-slate-500">Stage logs</h3><span className="text-[9px] text-slate-600">{selectedStageLogs.length} entries</span></div><div className="max-h-56 space-y-2 overflow-y-auto rounded-lg border border-white/[.06] bg-[#090c12] p-3 font-mono text-[10px]">{selectedStageLogs.length ? selectedStageLogs.map((entry) => <p key={entry.id} className={`leading-relaxed ${entry.severity === 'error' ? 'text-rose-300' : entry.severity === 'warn' ? 'text-amber-200' : 'text-slate-400'}`}><span className="mr-2 text-slate-700">{formatTime(entry.timestamp)}</span>{entry.message}</p>) : <p className="text-slate-600">No logs have been recorded for this stage yet.</p>}</div></div><div className="flex justify-end gap-2"><button onClick={() => { setSelectedStage(null); scrollTo('Command center'); }} className="rounded-lg border border-white/[.08] px-3 py-2 text-[10px] text-slate-400 transition hover:text-white">Open command center</button>{pipeline?.status === 'failed' && <button onClick={() => { setSelectedStage(null); retryPipeline(); }} className="rounded-lg bg-mint px-3 py-2 text-[10px] font-semibold text-[#06120e] transition hover:bg-emerald-300"><RotateCcw size={11} className="mr-1 inline" />Retry pipeline</button>}</div></div></div></div>}
      {showSettings && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm" onClick={() => setShowSettings(false)}><div className="w-full max-w-lg rounded-2xl border border-white/10 bg-[#111720] p-6 shadow-2xl" onClick={(event) => event.stopPropagation()}><div className="flex items-start justify-between"><div><span className="text-[10px] uppercase tracking-[.16em] text-mint">Workspace settings</span><h2 className="mt-2 text-lg font-semibold text-white">Project information</h2></div><button onClick={() => setShowSettings(false)} className="text-slate-500 hover:text-white"><X size={18} /></button></div><div className="mt-5 space-y-3">{[['Project', 'AutoDeploy — Automated CI/CD Pipeline'], ['Frontend', 'React 18 · Vite · Tailwind CSS'], ['Backend', 'Node.js · Express · SQLite'], ['Test runner', 'Jest · Supertest'], ['Local deployment', 'Docker Compose · ports 8080–8082'], ['Data location', 'backend/data/autodeploy.sqlite']].map(([key, value]) => <div key={key} className="flex justify-between gap-4 border-b border-white/[.05] pb-3 text-xs"><span className="text-slate-500">{key}</span><span className="text-right text-slate-200">{value}</span></div>)}</div><p className="mt-5 text-[10px] leading-relaxed text-slate-600">The pipeline executes local tooling on this machine. A production cloud deployment requires a separately configured deployment target and credentials.</p></div></div>}
      {toast && <div className={`fixed bottom-5 right-5 z-[60] flex max-w-[calc(100vw-2.5rem)] items-start gap-3 rounded-xl border px-4 py-3 shadow-2xl backdrop-blur-xl ${toast.type === 'error' ? 'border-rose-400/25 bg-[#1e1318]/95 text-rose-200' : 'border-mint/20 bg-[#101c18]/95 text-mint'}`}><span className="mt-0.5">{toast.type === 'error' ? <X size={15} /> : <CheckCircle2 size={15} />}</span><span className="text-xs leading-relaxed">{toast.message}</span><button onClick={() => setToast(null)} aria-label="Dismiss notification" className="ml-1 text-current/60 hover:text-current"><X size={13} /></button></div>}
    </div>
  );
}

function Metric({ title, value, caption, icon: Icon, color, trend }) {
  const colors = { violet: 'bg-violet/10 text-violet-200', mint: 'bg-mint/10 text-mint', rose: 'bg-rose-400/10 text-rose-300', blue: 'bg-blue-400/10 text-blue-300' };
  return <Card className="relative overflow-hidden p-4 sm:p-5"><div className="absolute -right-7 -top-10 h-24 w-24 rounded-full bg-white/[.015] blur-2xl" /><div className="relative flex items-start justify-between"><div><p className="text-[10px] font-medium uppercase tracking-[.13em] text-slate-500">{title}</p><p className="mt-3 text-[28px] font-semibold leading-none tracking-[-.05em] text-white">{value}</p></div><div className={`flex h-8 w-8 items-center justify-center rounded-lg ${colors[color]}`}><Icon size={16} /></div></div><div className="relative mt-4 flex items-center justify-between gap-2"><span className="truncate text-[10px] text-slate-600">{caption}</span><span className="shrink-0 text-[9px] text-slate-500">{trend}</span></div></Card>;
}

function HealthDatum({ label, value, icon: Icon }) {
  return <div className="rounded-lg border border-white/[.05] bg-white/[.018] p-2.5"><div className="flex items-center gap-1.5 text-[9px] text-slate-600"><Icon size={11} />{label}</div><p className="mt-1.5 truncate text-[11px] font-medium text-slate-300">{value}</p></div>;
}

function formatTime(value) {
  return value ? new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }) : '--:--:--';
}
function formatDate(value) {
  return value ? new Date(value).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'just now';
}
function formatDuration(milliseconds) {
  if (milliseconds < 1000) return `${Math.max(0, Math.round(milliseconds))} ms`;
  if (milliseconds < 60000) return `${(milliseconds / 1000).toFixed(1)} s`;
  return `${Math.floor(milliseconds / 60000)}m ${Math.floor((milliseconds % 60000) / 1000)}s`;
}
function formatUptime(seconds) {
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
  return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;
}

export default App;
