import React from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
  errorInfo: React.ErrorInfo | null;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  declare state: ErrorBoundaryState;
  declare props: { children: React.ReactNode };
  declare setState: React.Component<{ children: React.ReactNode }, ErrorBoundaryState>['setState'];

  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, error: null, errorInfo: null };
    this.handleReboot = this.handleReboot.bind(this);
    this.handleResetSession = this.handleResetSession.bind(this);
    this.handleDownloadLog = this.handleDownloadLog.bind(this);
  }

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    this.setState({ error, errorInfo });
    console.error('[ErrorBoundary] Caught error:', error, errorInfo);
  }

  handleReboot() {
    this.setState({ hasError: false, error: null, errorInfo: null });
    window.location.reload();
  }

  handleResetSession() {
    try {
      localStorage.clear();
      sessionStorage.clear();
    } catch {}
    window.location.replace('/');
  }

  handleDownloadLog() {
    const { error, errorInfo } = this.state;
    const timestamp = new Date().toISOString();
    const log = [
      `=== HEAVENLY DREAMS CRM — DIAGNOSTIC LOG ===`,
      `Timestamp : ${timestamp}`,
      `URL       : ${window.location.href}`,
      `UA        : ${navigator.userAgent}`,
      ``,
      `--- ERROR ---`,
      String(error),
      ``,
      `--- STACK TRACE ---`,
      error?.stack ?? 'No stack available',
      ``,
      `--- COMPONENT STACK ---`,
      errorInfo?.componentStack ?? 'No component stack',
    ].join('\n');

    const blob = new Blob([log], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `hd-crash-${timestamp.replace(/[:.]/g, '-')}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  }

  render() {
    if (!this.state.hasError) return this.props.children;

    const { error } = this.state;

    return (
      <div style={styles.overlay}>
        {/* Scanline overlay */}
        <div style={styles.scanlines} />

        <div style={styles.panel}>
          {/* Top status bar */}
          <div style={styles.statusBar}>
            <span style={styles.statusDot} />
            <span style={styles.statusText}>SISTEMA — FALLO CRÍTICO DETECTADO</span>
            <span style={styles.statusRight}>{new Date().toLocaleTimeString()}</span>
          </div>

          {/* Logo / title */}
          <div style={styles.header}>
            <div style={styles.glitchWrapper}>
              <h1 style={styles.title}>SYSTEM ERROR</h1>
              <h1 style={{ ...styles.title, ...styles.titleGlitch1 }}>SYSTEM ERROR</h1>
              <h1 style={{ ...styles.title, ...styles.titleGlitch2 }}>SYSTEM ERROR</h1>
            </div>
            <p style={styles.subtitle}>
              &gt;&gt; MÓDULO CRM HA ENCONTRADO UN ESTADO IRRECUPERABLE
            </p>
          </div>

          {/* Error box */}
          <div style={styles.errorBox}>
            <p style={styles.errorLabel}>EXCEPCIÓN CAPTURADA:</p>
            <p style={styles.errorMsg}>{String(error?.message || 'Unknown error')}</p>
            <p style={styles.errorStack}>
              {error?.stack?.split('\n').slice(0, 5).join('\n') ?? ''}
            </p>
          </div>

          {/* System info */}
          <div style={styles.sysInfo}>
            <div style={styles.sysRow}>
              <span style={styles.sysLabel}>URL</span>
              <span style={styles.sysValue}>{window.location.pathname}</span>
            </div>
            <div style={styles.sysRow}>
              <span style={styles.sysLabel}>HORA</span>
              <span style={styles.sysValue}>{new Date().toISOString()}</span>
            </div>
            <div style={styles.sysRow}>
              <span style={styles.sysLabel}>AGENTE</span>
              <span style={styles.sysValue}>{navigator.userAgent.slice(0, 60)}…</span>
            </div>
          </div>

          {/* Action buttons */}
          <div style={styles.actions}>
            <button style={{ ...styles.btn, ...styles.btnPrimary }} onClick={this.handleReboot}>
              ⟳ RE-BOOT SYSTEM
            </button>
            <button style={{ ...styles.btn, ...styles.btnDanger }} onClick={this.handleResetSession}>
              ✕ RESET SESSION NODES
            </button>
            <button style={{ ...styles.btn, ...styles.btnSecondary }} onClick={this.handleDownloadLog}>
              ↓ DOWNLOAD DIAGNOSTIC LOG
            </button>
          </div>

          <p style={styles.footer}>
            HEAVENLY DREAMS CRM &nbsp;|&nbsp; Kernel Diagnostics v1.0
          </p>
        </div>
      </div>
    );
  }
}

// ─── Inline styles (no Tailwind dependency in error paths) ───────────────────

const styles: Record<string, React.CSSProperties> = {
  overlay: {
    position: 'fixed',
    inset: 0,
    background: '#000d1a',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 99999,
    fontFamily: '"Courier New", Courier, monospace',
    overflow: 'auto',
    padding: '20px',
  },
  scanlines: {
    position: 'fixed',
    inset: 0,
    background:
      'repeating-linear-gradient(0deg, transparent, transparent 2px, rgba(0,229,255,0.015) 2px, rgba(0,229,255,0.015) 4px)',
    pointerEvents: 'none',
    zIndex: 1,
  },
  panel: {
    position: 'relative',
    zIndex: 2,
    width: '100%',
    maxWidth: '780px',
    border: '1px solid rgba(255, 50, 50, 0.6)',
    boxShadow: '0 0 60px rgba(255, 50, 50, 0.3), inset 0 0 60px rgba(255,0,0,0.03)',
    background: 'rgba(10, 2, 2, 0.95)',
    padding: '32px',
    borderRadius: '4px',
  },
  statusBar: {
    display: 'flex',
    alignItems: 'center',
    gap: '10px',
    marginBottom: '28px',
    paddingBottom: '12px',
    borderBottom: '1px solid rgba(255, 50, 50, 0.25)',
  },
  statusDot: {
    width: '8px',
    height: '8px',
    borderRadius: '50%',
    background: '#ff3232',
    boxShadow: '0 0 10px #ff3232',
    animation: 'pulse 1.2s ease-in-out infinite',
    display: 'inline-block',
  },
  statusText: {
    color: '#ff5555',
    fontSize: '10px',
    fontWeight: 'bold',
    letterSpacing: '0.15em',
    textTransform: 'uppercase',
    flex: 1,
  },
  statusRight: {
    color: 'rgba(255,85,85,0.5)',
    fontSize: '10px',
    letterSpacing: '0.1em',
  },
  header: {
    marginBottom: '24px',
  },
  glitchWrapper: {
    position: 'relative',
    display: 'inline-block',
    marginBottom: '10px',
  },
  title: {
    fontSize: '42px',
    fontWeight: '900',
    color: '#ff2222',
    letterSpacing: '0.1em',
    textShadow: '0 0 30px rgba(255,34,34,0.8)',
    margin: 0,
  },
  titleGlitch1: {
    position: 'absolute',
    top: 0,
    left: '2px',
    color: '#00e5ff',
    opacity: 0.5,
    clipPath: 'inset(30% 0 50% 0)',
  },
  titleGlitch2: {
    position: 'absolute',
    top: 0,
    left: '-2px',
    color: '#ff00aa',
    opacity: 0.4,
    clipPath: 'inset(60% 0 20% 0)',
  },
  subtitle: {
    color: 'rgba(255, 100, 100, 0.7)',
    fontSize: '12px',
    letterSpacing: '0.08em',
    margin: '8px 0 0',
  },
  errorBox: {
    background: 'rgba(255, 10, 10, 0.05)',
    border: '1px solid rgba(255, 50, 50, 0.3)',
    borderRadius: '2px',
    padding: '16px',
    marginBottom: '16px',
  },
  errorLabel: {
    color: 'rgba(255,80,80,0.6)',
    fontSize: '9px',
    fontWeight: 'bold',
    letterSpacing: '0.2em',
    textTransform: 'uppercase',
    margin: '0 0 8px',
  },
  errorMsg: {
    color: '#ff6666',
    fontSize: '14px',
    fontWeight: 'bold',
    margin: '0 0 10px',
    wordBreak: 'break-all',
  },
  errorStack: {
    color: 'rgba(200, 80, 80, 0.6)',
    fontSize: '10px',
    lineHeight: '1.7',
    margin: 0,
    whiteSpace: 'pre-wrap',
    wordBreak: 'break-all',
  },
  sysInfo: {
    marginBottom: '24px',
    borderTop: '1px solid rgba(255,50,50,0.15)',
    paddingTop: '14px',
  },
  sysRow: {
    display: 'flex',
    gap: '16px',
    marginBottom: '6px',
  },
  sysLabel: {
    color: 'rgba(255,80,80,0.5)',
    fontSize: '9px',
    fontWeight: 'bold',
    letterSpacing: '0.15em',
    textTransform: 'uppercase',
    minWidth: '60px',
    paddingTop: '2px',
  },
  sysValue: {
    color: 'rgba(220,120,120,0.75)',
    fontSize: '10px',
    wordBreak: 'break-all',
  },
  actions: {
    display: 'flex',
    gap: '12px',
    flexWrap: 'wrap',
    marginBottom: '28px',
  },
  btn: {
    flex: 1,
    minWidth: '160px',
    padding: '12px 16px',
    fontSize: '10px',
    fontWeight: 'bold',
    letterSpacing: '0.15em',
    textTransform: 'uppercase',
    cursor: 'pointer',
    border: '1px solid',
    borderRadius: '2px',
    fontFamily: 'inherit',
    transition: 'all 0.2s',
  },
  btnPrimary: {
    background: 'rgba(0, 229, 255, 0.08)',
    color: '#00e5ff',
    borderColor: 'rgba(0, 229, 255, 0.4)',
    boxShadow: '0 0 12px rgba(0,229,255,0.1)',
  },
  btnDanger: {
    background: 'rgba(255, 30, 30, 0.1)',
    color: '#ff5555',
    borderColor: 'rgba(255, 50, 50, 0.4)',
    boxShadow: '0 0 12px rgba(255,30,30,0.1)',
  },
  btnSecondary: {
    background: 'rgba(100, 100, 100, 0.1)',
    color: 'rgba(200,200,200,0.7)',
    borderColor: 'rgba(150,150,150,0.25)',
  },
  footer: {
    color: 'rgba(255,50,50,0.25)',
    fontSize: '9px',
    letterSpacing: '0.15em',
    textAlign: 'center',
    textTransform: 'uppercase',
    margin: 0,
  },
};

export default ErrorBoundary;
