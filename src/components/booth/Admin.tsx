"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { api, jsonBody, type AdminMeme, type GalleryItem } from "@/lib/api";
import styles from "./Booth.module.css";

function PrivateImage({
  src,
  token,
  alt,
  portrait = false,
}: {
  src: string;
  token: string;
  alt: string;
  portrait?: boolean;
}) {
  const className = portrait
    ? `${styles.cardImage} ${styles.portrait}`
    : styles.cardImage;
  const [url, setUrl] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    let objectUrl = "";
    void fetch(src, {
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal,
    })
      .then((response) => {
        if (!response.ok) throw new Error("Image unavailable");
        return response.blob();
      })
      .then((blob) => {
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch(() => undefined);
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [src, token]);
  return url ? (
    <Image
      unoptimized
      width={portrait ? 360 : 640}
      height={portrait ? 640 : 480}
      className={className}
      src={url}
      alt={alt}
      loading="lazy"
    />
  ) : (
    <div className={className} aria-label="Image loading" />
  );
}

export function Admin() {
  const [token, setToken] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<"memes" | "recreations">("memes");
  const [memes, setMemes] = useState<AdminMeme[]>([]);
  const [recreations, setRecreations] = useState<GalleryItem[]>([]);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [revision, setRevision] = useState(0);
  const form = useRef<HTMLFormElement>(null);
  const editing = useRef(false);
  const authHeaders = { Authorization: `Bearer ${token}` };

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    const headers = { Authorization: `Bearer ${token}` };
    void (
      tab === "memes"
        ? api<AdminMeme[]>("/api/admin/memes", {
            headers,
            signal: controller.signal,
          }).then(setMemes)
        : api<{ items: GalleryItem[]; hasMore: boolean }>(
            `/api/admin/recreations?page=${page}`,
            { headers, signal: controller.signal },
          ).then((result) => {
            setRecreations(result.items);
            setHasMore(result.hasMore);
          })
    ).catch((error) => {
      if (!controller.signal.aborted) setError(error.message);
    });
    return () => controller.abort();
  }, [token, tab, page, revision]);

  async function action(work: () => Promise<unknown>, message: string) {
    if (editing.current) return;
    editing.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await work();
      setNotice(message);
      setRevision((value) => value + 1);
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(false);
      editing.current = false;
    }
  }

  async function login(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    await action(async () => {
      const response = await api<{ token: string }>(
        "/api/admin/login",
        jsonBody({
          email: fields.get("email"),
          password: fields.get("password"),
        }),
      );
      setToken(response.token);
    }, "Signed in.");
  }

  async function upload(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const file = fields.get("image") as File;
    await action(async () => {
      if (!file?.size || file.size > 8 * 1024 * 1024)
        throw new Error("Choose a photo smaller than 8 MB.");
      const query = new URLSearchParams({
        title: String(fields.get("title")),
        description: String(fields.get("description") || ""),
        category: String(fields.get("category") || ""),
      });
      await api(`/api/admin/memes?${query}`, {
        method: "POST",
        headers: { ...authHeaders, "Content-Type": file.type },
        body: file,
      });
      form.current?.reset();
    }, "Meme uploaded and activated.");
  }

  return (
    <>
      <p className={styles.eyebrow}>Behind the booth</p>
      <h1 className={styles.title}>Make room for more memes.</h1>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className={styles.success} role="status">
          {notice}
        </p>
      )}
      {!token ? (
        <section className={styles.panel} style={{ maxWidth: 500 }}>
          <h2>Operator sign in</h2>
          <p className={styles.note}>
            Use a Supabase account that has been granted admin access.
          </p>
          <form onSubmit={login}>
            <label className={styles.label}>
              Email
              <input
                className={styles.input}
                name="email"
                type="email"
                autoComplete="username"
                required
              />
            </label>
            <label className={styles.label}>
              Password
              <input
                className={styles.input}
                name="password"
                type="password"
                autoComplete="current-password"
                required
              />
            </label>
            <button className={styles.primary} disabled={busy}>
              {busy ? "Signing in…" : "Sign in"}
            </button>
          </form>
          <p className={styles.note}>
            Admin tools become available after the booth’s Supabase setup is
            complete.
          </p>
        </section>
      ) : (
        <>
          <div className={styles.actions}>
            <button
              className={styles.secondary}
              onClick={() => {
                setToken("");
                setMemes([]);
                setRecreations([]);
                setNotice("");
              }}
            >
              Sign out
            </button>
            <button
              className={styles.secondary}
              onClick={() => {
                setError("");
                setRevision((value) => value + 1);
              }}
            >
              Refresh
            </button>
          </div>
          <div className={styles.tabs}>
            <button
              className={tab === "memes" ? styles.primary : styles.secondary}
              onClick={() => setTab("memes")}
              aria-pressed={tab === "memes"}
            >
              Templates
            </button>
            <button
              className={
                tab === "recreations" ? styles.primary : styles.secondary
              }
              onClick={() => setTab("recreations")}
              aria-pressed={tab === "recreations"}
            >
              Moderation
            </button>
          </div>
          {tab === "memes" ? (
            <>
              <section className={styles.panel}>
                <h2>Add a meme</h2>
                <form ref={form} onSubmit={upload}>
                  <div className={styles.grid}>
                    <div>
                      <label className={styles.label}>
                        Title
                        <input
                          className={styles.input}
                          name="title"
                          required
                          maxLength={160}
                        />
                      </label>
                      <label className={styles.label}>
                        Category
                        <input
                          className={styles.input}
                          name="category"
                          maxLength={100}
                        />
                      </label>
                    </div>
                    <div>
                      <label className={styles.label}>
                        Description
                        <textarea
                          className={styles.input}
                          name="description"
                          maxLength={2000}
                        />
                      </label>
                      <label className={styles.label}>
                        Image · JPEG, PNG, WebP · up to 8 MB
                        <input
                          className={styles.input}
                          name="image"
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          required
                        />
                      </label>
                    </div>
                  </div>
                  <button className={styles.primary} disabled={busy}>
                    Upload template
                  </button>
                </form>
              </section>
              <div className={styles.wall}>
                {memes.map((meme) => (
                  <article className={styles.card} key={meme.id}>
                    <PrivateImage
                      src={`/api/admin/memes/${meme.id}/image`}
                      token={token}
                      alt={meme.title}
                    />
                    <form
                      className={styles.cardBody}
                      onSubmit={(event) => {
                        event.preventDefault();
                        const fields = new FormData(event.currentTarget);
                        void action(
                          () =>
                            api(`/api/admin/memes/${meme.id}`, {
                              method: "PATCH",
                              headers: {
                                ...authHeaders,
                                "Content-Type": "application/json",
                              },
                              body: JSON.stringify({
                                title: fields.get("title"),
                                description: fields.get("description"),
                                category: fields.get("category"),
                                is_active: fields.get("active") === "on",
                              }),
                            }),
                          "Template updated.",
                        );
                      }}
                    >
                      <label className={styles.label}>
                        Title
                        <input
                          className={styles.input}
                          name="title"
                          defaultValue={meme.title}
                          required
                          maxLength={160}
                        />
                      </label>
                      <label className={styles.label}>
                        Category
                        <input
                          className={styles.input}
                          name="category"
                          defaultValue={meme.category}
                          maxLength={100}
                        />
                      </label>
                      <label className={styles.label}>
                        Description
                        <textarea
                          className={styles.input}
                          name="description"
                          defaultValue={meme.description}
                          maxLength={2000}
                        />
                      </label>
                      <label className={styles.check}>
                        <input
                          name="active"
                          type="checkbox"
                          defaultChecked={meme.is_active}
                        />
                        Active in the booth
                      </label>
                      <div className={styles.actions}>
                        <button className={styles.secondary} disabled={busy}>
                          Save
                        </button>
                        <button
                          type="button"
                          className={styles.danger}
                          disabled={busy}
                          onClick={() => {
                            if (
                              window.confirm(
                                `Delete “${meme.title}”? This cannot be undone.`,
                              )
                            )
                              void action(
                                () =>
                                  api(`/api/admin/memes/${meme.id}`, {
                                    method: "DELETE",
                                    headers: authHeaders,
                                  }),
                                "Template deleted.",
                              );
                          }}
                        >
                          Delete
                        </button>
                      </div>
                    </form>
                  </article>
                ))}
              </div>
            </>
          ) : (
            <>
              <p className={styles.note}>
                Only approve photos suitable for public display. A photo
                requires participant consent before it can be published.
              </p>
              <div className={styles.wall}>
                {recreations.map((item) => (
                  <article className={styles.card} key={item.id}>
                    <PrivateImage
                      src={item.thumbnail}
                      token={token}
                      alt={item.title}
                      portrait
                    />
                    <div className={styles.cardBody}>
                      <h2>{item.title}</h2>
                      <p className={styles.note}>
                        {item.moderation_status} ·{" "}
                        {item.consent
                          ? "Sharing consent given"
                          : "No sharing consent"}
                      </p>
                      <div className={styles.actions}>
                        <button
                          className={styles.primary}
                          disabled={
                            busy ||
                            !item.consent ||
                            item.moderation_status === "approved"
                          }
                          onClick={() =>
                            action(
                              () =>
                                api(
                                  `/api/admin/recreations/${item.id}/moderation`,
                                  {
                                    method: "PATCH",
                                    headers: {
                                      ...authHeaders,
                                      "Content-Type": "application/json",
                                    },
                                    body: JSON.stringify({
                                      status: "approved",
                                    }),
                                  },
                                ),
                              "Photo published on the Meme Wall.",
                            )
                          }
                        >
                          Approve
                        </button>
                        <button
                          className={styles.secondary}
                          disabled={busy || item.moderation_status === "hidden"}
                          onClick={() =>
                            action(
                              () =>
                                api(
                                  `/api/admin/recreations/${item.id}/moderation`,
                                  {
                                    method: "PATCH",
                                    headers: {
                                      ...authHeaders,
                                      "Content-Type": "application/json",
                                    },
                                    body: JSON.stringify({ status: "hidden" }),
                                  },
                                ),
                              "Photo hidden from the Meme Wall.",
                            )
                          }
                        >
                          Hide
                        </button>
                        <button
                          className={styles.danger}
                          disabled={busy}
                          onClick={() => {
                            if (
                              window.confirm("Permanently delete this photo?")
                            )
                              void action(
                                () =>
                                  api(`/api/admin/recreations/${item.id}`, {
                                    method: "DELETE",
                                    headers: authHeaders,
                                  }),
                                "Photo deleted.",
                              );
                          }}
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  </article>
                ))}
              </div>
              {!recreations.length && (
                <div className={styles.empty}>No submissions on this page.</div>
              )}
              <div className={styles.actions}>
                <button
                  className={styles.secondary}
                  disabled={page === 0}
                  onClick={() => setPage((value) => value - 1)}
                >
                  Previous
                </button>
                <span>Page {page + 1}</span>
                <button
                  className={styles.secondary}
                  disabled={!hasMore}
                  onClick={() => setPage((value) => value + 1)}
                >
                  Next
                </button>
              </div>
            </>
          )}
        </>
      )}
    </>
  );
}
