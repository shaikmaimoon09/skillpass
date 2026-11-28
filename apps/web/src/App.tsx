import { Link, Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { useEffect, useMemo, useState } from "react";
import { api, getToken, setToken } from "./api";

type User = {
  sub: string;
  email: string;
  name: string;
  roles: string[];
  centreId?: string;
  districtId?: string;
};

export function App() {
  const [user, setUser] = useState<User | null>(null);
  const location = useLocation();

  useEffect(() => {
    if (!getToken()) return;
    api<{ user: User }>("/v1/me")
      .then((r) => setUser(r.user))
      .catch(() => setToken(null));
  }, []);

  useEffect(() => {
    if (!getToken()) return;
    const es = new EventSource("/v1/events");
    es.addEventListener("domain", () => {
      window.dispatchEvent(new Event("skillpass:refresh"));
    });
    return () => es.close();
  }, [user]);

  return (
    <div className="shell">
      {location.pathname === "/" ? null : (
        <nav className="nav">
          <Link to="/" className={location.pathname === "/" ? "active" : ""}>
            Home
          </Link>
          {user?.roles.includes("CENTRE_USER") && <Link to="/centre">Centre</Link>}
          {(user?.roles.includes("DISTRICT_OFFICER") ||
            user?.roles.includes("QUALITY_OFFICER") ||
            user?.roles.includes("STATE_OFFICER")) && <Link to="/queue">Work queue</Link>}
          {user?.roles.includes("STATE_OFFICER") && <Link to="/state">State</Link>}
          <Link to="/verify">Verify</Link>
          <Link to="/partner">Partner</Link>
          {user ? (
            <button
              className="btn-ghost"
              onClick={() => {
                setToken(null);
                setUser(null);
              }}
            >
              Sign out ({user.name})
            </button>
          ) : (
            <Link to="/login">Sign in</Link>
          )}
        </nav>
      )}
      <Routes>
        <Route path="/" element={<Home user={user} />} />
        <Route path="/login" element={<Login onLogin={setUser} />} />
        <Route path="/centre" element={user ? <CentrePage /> : <Navigate to="/login" />} />
        <Route path="/queue" element={user ? <QueuePage /> : <Navigate to="/login" />} />
        <Route path="/state" element={user ? <StatePage /> : <Navigate to="/login" />} />
        <Route path="/verify" element={<VerifyPage />} />
        <Route path="/verify/:ref" element={<VerifyPage />} />
        <Route path="/partner" element={<PartnerPage />} />
      </Routes>
    </div>
  );
}

function Home({ user }: { user: User | null }) {
  return (
    <>
      <section className="hero">
        <div>
          <p className="muted" style={{ color: "rgba(247,243,234,0.7)" }}>
            Navodaya Skills Mission
          </p>
          <h1 className="brand">SkillPass</h1>
          <p className="tagline">
            Decide who qualifies, issue certificates reliably, and keep verification available even when other
            services fail.
          </p>
        </div>
        <div className="nav" style={{ margin: 0 }}>
          {user ? <Link to="/centre">Open workspace</Link> : <Link to="/login">Sign in</Link>}
          <Link to="/verify">Verify a certificate</Link>
        </div>
      </section>
      <div className="grid two">
        <div className="panel">
          <h2>Demo accounts</h2>
          <p className="muted">Password for all: Password1!</p>
          <ul>
            <li>centre@skillpass.local</li>
            <li>district1@skillpass.local / district2@skillpass.local</li>
            <li>quality@skillpass.local</li>
            <li>state@skillpass.local</li>
          </ul>
        </div>
        <div className="panel">
          <h2>Architecture snapshot</h2>
          <p className="muted">
            Separate services own IAM, rules, batch/workflow, certificates, delivery, and verification. Mutations
            write an outbox in the same transaction; a durable event log fans out work. Verification is a rebuildable
            projection.
          </p>
        </div>
      </div>
    </>
  );
}

function Login({ onLogin }: { onLogin: (u: User) => void }) {
  const nav = useNavigate();
  const [email, setEmail] = useState("centre@skillpass.local");
  const [password, setPassword] = useState("Password1!");
  const [error, setError] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    try {
      const result = await api<{ token: string; user: User }>("/v1/auth/login", {
        method: "POST",
        body: JSON.stringify({ email, password }),
      });
      setToken(result.token);
      onLogin(result.user);
      nav("/centre");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <div className="panel" style={{ maxWidth: 420 }}>
      <h1>Sign in</h1>
      <form onSubmit={submit}>
        <label>
          Email
          <input value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label>
          Password
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        {error && <p className="error">{error}</p>}
        <button className="btn-primary" type="submit">
          Continue
        </button>
      </form>
    </div>
  );
}

function CentrePage() {
  const [courses, setCourses] = useState<any[]>([]);
  const [courseId, setCourseId] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [batches, setBatches] = useState<any[]>([]);
  const [selected, setSelected] = useState<any>(null);
  const [message, setMessage] = useState("");
  const [errors, setErrors] = useState<any[]>([]);

  async function refresh() {
    const c = await api<{ items: any[] }>("/v1/courses");
    setCourses(c.items);
    if (!courseId && c.items[0]) setCourseId(c.items[0].id);
    const b = await api<{ items: any[] }>("/v1/batches");
    setBatches(b.items);
  }

  useEffect(() => {
    void refresh();
    const onRefresh = () => void refresh();
    window.addEventListener("skillpass:refresh", onRefresh);
    return () => window.removeEventListener("skillpass:refresh", onRefresh);
  }, []);

  async function validate() {
    if (!file) return;
    const fd = new FormData();
    fd.append("file", file);
    const result = await api<any>("/v1/batches/imports/validate", { method: "POST", body: fd });
    setErrors(result.errors ?? []);
    setMessage(result.valid ? `Valid: ${result.rowCount} rows` : `Invalid: ${result.errors.length} issues`);
  }

  async function createBatch() {
    if (!file || !courseId) return;
    const course = courses.find((c) => c.id === courseId);
    const fd = new FormData();
    fd.append("file", file);
    fd.append("courseId", courseId);
    fd.append("courseCode", course?.code ?? "ELC-101");
    const result = await api<any>("/v1/batches", { method: "POST", body: fd });
    setMessage(`Batch ${result.batch.id} created (${result.batch.qualifying_count} qualifying)`);
    await refresh();
    setSelected(await api(`/v1/batches/${result.batch.id}`));
  }

  async function submit(id: string) {
    await api(`/v1/batches/${id}/submit`, { method: "POST", body: "{}" });
    setMessage("Submitted for district review");
    await refresh();
    setSelected(await api(`/v1/batches/${id}`));
  }

  return (
    <div className="grid">
      <div className="panel">
        <h1>Training centre</h1>
        <label>
          Course
          <select value={courseId} onChange={(e) => setCourseId(e.target.value)}>
            {courses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.code} — {c.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Spreadsheet (.xlsx)
          <input type="file" accept=".xlsx" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </label>
        <div className="nav">
          <button className="btn-ghost" onClick={() => void validate()}>
            Validate
          </button>
          <button className="btn-create" onClick={() => void createBatch()}>
            Create batch
          </button>
        </div>
        {message && <p>{message}</p>}
        {errors.length > 0 && (
          <pre className="error">{JSON.stringify(errors, null, 2)}</pre>
        )}
      </div>
      <div className="panel">
        <h2>Batches</h2>
        <table className="table">
          <thead>
            <tr>
              <th>Course</th>
              <th>State</th>
              <th>Candidates</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {batches.map((b) => (
              <tr key={b.id}>
                <td>{b.course_code}</td>
                <td>
                  <span className={`badge ${b.state}`}>{b.state}</span>
                </td>
                <td>
                  {b.qualifying_count}/{b.candidate_count}
                </td>
                <td>
                  <button className="btn-ghost" onClick={() => void api(`/v1/batches/${b.id}`).then(setSelected)}>
                    Open
                  </button>
                  {["DRAFT", "RETURNED"].includes(b.state) && (
                    <button className="btn-primary" onClick={() => void submit(b.id)}>
                      Submit
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {selected && (
        <div className="panel">
          <h2>Batch detail</h2>
          <p className="muted">
            Rule v{selected.pinned_rule_version} · {selected.state}
          </p>
          <table className="table">
            <thead>
              <tr>
                <th>Candidate</th>
                <th>Attendance</th>
                <th>Theory</th>
                <th>Qualifies</th>
              </tr>
            </thead>
            <tbody>
              {(selected.candidates ?? []).map((c: any) => (
                <tr key={c.id}>
                  <td>{c.full_name}</td>
                  <td>{c.attendance_percent}</td>
                  <td>{c.theory_marks}</td>
                  <td>{c.qualifies ? "yes" : "no"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function QueuePage() {
  const [items, setItems] = useState<any[]>([]);
  const [reason, setReason] = useState("Reviewed and approved");
  const [message, setMessage] = useState("");

  async function refresh() {
    const r = await api<{ items: any[] }>("/v1/work-queue");
    setItems(r.items);
  }

  useEffect(() => {
    void refresh();
    const onRefresh = () => void refresh();
    window.addEventListener("skillpass:refresh", onRefresh);
    return () => window.removeEventListener("skillpass:refresh", onRefresh);
  }, []);

  async function decide(id: string, decision: string) {
    await api(`/v1/batches/${id}/decisions`, {
      method: "POST",
      body: JSON.stringify({ decision, reason }),
    });
    setMessage(`${decision} recorded`);
    await refresh();
  }

  return (
    <div className="panel">
      <h1>Work queue</h1>
      <label>
        Decision reason
        <input value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      {message && <p>{message}</p>}
      <table className="table">
        <thead>
          <tr>
            <th>Course</th>
            <th>State</th>
            <th>Size</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {items.map((b) => (
            <tr key={b.id}>
              <td>{b.course_code}</td>
              <td>
                <span className={`badge ${b.state}`}>{b.state}</span>
              </td>
              <td>{b.candidate_count}</td>
              <td className="nav">
                {b.current_user_decided ? (
                  <span className="muted">Decision recorded</span>
                ) : (
                  <>
                    <button className="btn-approve" onClick={() => void decide(b.id, "APPROVE")}>
                      Approve
                    </button>
                    <button className="btn-ghost" onClick={() => void decide(b.id, "RETURN")}>
                      Return
                    </button>
                    <button className="btn-ghost" onClick={() => void decide(b.id, "REJECT")}>
                      Reject
                    </button>
                  </>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function StatePage() {
  const [certificates, setCertificates] = useState<any[]>([]);
  const [cancelReason, setCancelReason] = useState("Fraudulent document");
  const [message, setMessage] = useState("");

  async function refresh() {
    const r = await api<{ items: any[] }>("/v1/certificates");
    setCertificates(r.items);
  }

  useEffect(() => {
    void refresh();
  }, []);

  async function cancel(id: string) {
    await api(`/v1/certificates/${id}/cancel`, {
      method: "POST",
      body: JSON.stringify({ reason: cancelReason }),
    });
    setMessage("Cancelled");
    await refresh();
  }

  return (
    <div className="panel">
      <h1>State office</h1>
      <label>
        Cancellation reason
        <input value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} />
      </label>
      {message && <p>{message}</p>}
      <table className="table">
        <thead>
          <tr>
            <th>Number</th>
            <th>Name</th>
            <th>Status</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {certificates.map((c) => (
            <tr key={c.id}>
              <td>{c.certificate_number}</td>
              <td>{c.candidate_name}</td>
              <td>
                <span className={`badge ${c.status}`}>{c.status}</span>
              </td>
              <td>
                {c.status === "VALID" && (
                  <button className="btn-ghost" onClick={() => void cancel(c.id)}>
                    Cancel
                  </button>
                )}
                <Link to={`/verify/${c.opaque_reference}`}>Verify</Link>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function VerifyPage() {
  const location = useLocation();
  const initial = useMemo(() => location.pathname.split("/verify/")[1] ?? "", [location.pathname]);
  const [ref, setRef] = useState(initial);
  const [result, setResult] = useState<any>(null);
  const [error, setError] = useState("");

  async function run(e?: React.FormEvent) {
    e?.preventDefault();
    try {
      setError("");
      const r = await api(`/v1/verify/${ref}`);
      setResult(r);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  useEffect(() => {
    if (initial) void run();
  }, [initial]);

  return (
    <div className="panel" style={{ maxWidth: 560 }}>
      <h1>Public verification</h1>
      <form onSubmit={run}>
        <label>
          Opaque reference
          <input value={ref} onChange={(e) => setRef(e.target.value)} placeholder="from QR / certificate" />
        </label>
        <button className="btn-primary" type="submit">
          Verify
        </button>
      </form>
      {error && <p className="error">{error}</p>}
      {result && (
        <div style={{ marginTop: "1rem" }}>
          <span className={`badge ${result.status}`}>{result.status}</span>
          {result.status !== "NOT_FOUND" && (
            <>
              <p>
                <strong>{result.candidateDisplayName}</strong>
              </p>
              <p className="muted">
                {result.certificateNumber} · {result.course} · {result.issueDate} · {result.issuer}
              </p>
              {result.replacedBy && <p>Replaced by: {result.replacedBy}</p>}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function PartnerPage() {
  const [refs, setRefs] = useState("");
  const [results, setResults] = useState<any[]>([]);
  const [error, setError] = useState("");

  async function run(e: React.FormEvent) {
    e.preventDefault();
    try {
      setError("");
      const references = refs
        .split(/[\n,]/)
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await fetch("/v1/partner/verifications:bulk", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": "sp_demo_partner_key_0001",
        },
        body: JSON.stringify({ references }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || data.title || res.statusText);
      setResults(data.results);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <div className="panel">
      <h1>Partner bulk verify</h1>
      <p className="muted">Uses demo API key sp_demo_partner_key_0001</p>
      <form onSubmit={run}>
        <label>
          Opaque references (comma or newline separated, max 1000)
          <textarea rows={6} value={refs} onChange={(e) => setRefs(e.target.value)} />
        </label>
        <button className="btn-primary" type="submit">
          Check
        </button>
      </form>
      {error && <p className="error">{error}</p>}
      <table className="table">
        <thead>
          <tr>
            <th>Reference</th>
            <th>Status</th>
            <th>Name</th>
          </tr>
        </thead>
        <tbody>
          {results.map((r) => (
            <tr key={r.reference}>
              <td>{r.reference}</td>
              <td>
                <span className={`badge ${r.status}`}>{r.status}</span>
              </td>
              <td>{r.candidateDisplayName ?? "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
