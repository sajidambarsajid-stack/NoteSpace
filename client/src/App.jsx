
import { useEffect, useMemo, useState } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Italic from "@tiptap/extension-italic";
import Underline from "@tiptap/extension-underline";
import Link from "@tiptap/extension-link";
import DOMPurify from "dompurify";
import "./App.css";
import "./RichTextEditor.css";

const API = import.meta.env.VITE_API_URL || "http://localhost:3000/api";
function toDateTimeLocal(value) {
  if (!value) return "";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return "";

  const offset = date.getTimezoneOffset() * 60000;

  return new Date(date.getTime() - offset)
    .toISOString()
    .slice(0, 16);
}

function App() {
  const [token, setToken] = useState(localStorage.getItem("token") || "");
  const [user, setUser] = useState(null);

  const [authMode, setAuthMode] = useState("login");
  const [authName, setAuthName] = useState("");
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");

  const [page, setPage] = useState("dashboard");
  const [darkMode, setDarkMode] = useState(
    localStorage.getItem("theme") === "dark"
  );

  const [notes, setNotes] = useState([]);
  const [archivedNotes, setArchivedNotes] = useState([]);
  const [trashNotes, setTrashNotes] = useState([]);
  const [categories, setCategories] = useState([]);
  const [tags, setTags] = useState([]);

  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [tagInput, setTagInput] = useState("");
  const [editingId, setEditingId] = useState(null);

  // CATEGORY MANAGEMENT
  const [categoryName, setCategoryName] = useState("");
  const [editingCategoryId, setEditingCategoryId] = useState(null);
  const [categoryLoading, setCategoryLoading] = useState(false);

  // TAG MANAGEMENT
  const [tagName, setTagName] = useState("");
  const [editingTagId, setEditingTagId] = useState(null);
  const [tagLoading, setTagLoading] = useState(false);

  // REMINDER SETTINGS
  const [reminderAt, setReminderAt] = useState("");

  const [notificationsEnabled, setNotificationsEnabled] = useState(
    typeof window !== "undefined" &&
      "Notification" in window &&
      Notification.permission === "granted"
  );

  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [tagFilter, setTagFilter] = useState("");
  const [sortBy, setSortBy] = useState("newest");

  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);
  const [dataLoading, setDataLoading] = useState(false);

  const [editorLoadKey, setEditorLoadKey] = useState(0);

  // PROFILE SETTINGS
  const [profileName, setProfileName] = useState("");
  const [profileEmail, setProfileEmail] = useState("");

  // PASSWORD SETTINGS
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  // --------------------------------
  // RICH TEXT EDITOR
  // --------------------------------

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        link: false,
        underline: false,
        italic: false,
      }),
      Italic,
      Underline,
      Link.configure({
        openOnClick: false,
        autolink: true,
        linkOnPaste: true,
        HTMLAttributes: {
          target: "_blank",
          rel: "noopener noreferrer",
        },
      }),
    ],
    content: "<p></p>",
    onUpdate: ({ editor }) => {
      setContent(editor.getHTML());
    },
  });

  // --------------------------------
  // API HELPER
  // --------------------------------

  const apiRequest = async (path, options = {}) => {
    const response = await fetch(`${API}${path}`, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...options.headers,
      },
    });

    const data = await response.json().catch(() => ({}));

    if (response.status === 401 || response.status === 403) {
      logout();
      throw new Error("Your session expired. Please log in again.");
    }

    if (!response.ok) {
      throw new Error(data.error || "Something went wrong");
    }

    return data;
  };

  // --------------------------------
  // LOGIN SESSION
  // --------------------------------

  useEffect(() => {
    if (!token) return;

    const verifyUser = async () => {
      try {
        const response = await fetch(`${API}/auth/me`, {
          headers: { Authorization: `Bearer ${token}` },
        });

        if (!response.ok) {
          logout();
          return;
        }

        const data = await response.json();
        setUser(data);
        await loadApplicationData();
      } catch {
        logout();
      }
    };

    verifyUser();
  }, [token]);

  // --------------------------------
  // THEME
  // --------------------------------

  useEffect(() => {
    document.body.classList.toggle("dark-mode", darkMode);
    localStorage.setItem("theme", darkMode ? "dark" : "light");
  }, [darkMode]);

  // --------------------------------
  // REMINDER NOTIFICATIONS
  // --------------------------------

  useEffect(() => {
    if (
      !token ||
      !notificationsEnabled ||
      !("Notification" in window)
    ) {
      return;
    }

    let checking = false;

    const checkReminders = async () => {
      if (checking) return;

      checking = true;

      try {
        const dueReminders = await apiRequest("/reminders/due");

        for (const reminder of dueReminders) {
          new Notification("NoteSpace Reminder", {
            body: reminder.title,
            tag: `notespace-${reminder.id}`,
          });

          await apiRequest(
            `/notes/${reminder.id}/reminder-sent`,
            { method: "PATCH" }
          );
        }
      } catch (error) {
        console.error("Reminder notification error:", error);
      } finally {
        checking = false;
      }
    };

    checkReminders();

    const interval = setInterval(checkReminders, 30000);

    return () => clearInterval(interval);
  }, [token, notificationsEnabled]);

  // --------------------------------
  // PROFILE FIELD SYNCHRONIZATION
  // --------------------------------

  useEffect(() => {
    if (user) {
      setProfileName(user.name || "");
      setProfileEmail(user.email || "");
    }
  }, [user]);

  // --------------------------------
  // EDITOR CONTENT
  // --------------------------------

  useEffect(() => {
    if (editor) {
      const safeContent = DOMPurify.sanitize(content || "<p></p>");
      editor.commands.setContent(safeContent || "<p></p>");
    }
  }, [editor, editorLoadKey]);

  // --------------------------------
  // AUTHENTICATION
  // --------------------------------

  const handleAuth = async (e) => {
    e.preventDefault();
    setLoading(true);
    setMessage("");

    try {
      const endpoint =
        authMode === "login" ? "/auth/login" : "/auth/register";

      const response = await fetch(`${API}${endpoint}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: authName,
          email: authEmail,
          password: authPassword,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Authentication failed");
      }

      localStorage.setItem("token", data.token);
      setUser(data.user);
      setToken(data.token);
      setMessage("");
    } catch (error) {
      setMessage(error.message);
    } finally {
      setLoading(false);
    }
  };

  // --------------------------------
  // LOGOUT
  // --------------------------------

  const logout = () => {
    localStorage.removeItem("token");
    setToken("");
    setUser(null);
    setNotes([]);
    setArchivedNotes([]);
    setTrashNotes([]);
    setCategories([]);
    setTags([]);
    setPage("dashboard");
    clearForm();
    setCategoryName("");
    setEditingCategoryId(null);
    setTagName("");
    setEditingTagId(null);
  };

  // --------------------------------
  // UPDATE PROFILE
  // --------------------------------

  const handleProfileUpdate = async (e) => {
    e.preventDefault();
    setLoading(true);
    setMessage("");

    try {
      const data = await apiRequest("/auth/profile", {
        method: "PUT",
        body: JSON.stringify({
          name: profileName,
          email: profileEmail,
        }),
      });

      setUser(data.user);
      setMessage("Profile updated successfully!");
    } catch (error) {
      setMessage(error.message);
    } finally {
      setLoading(false);
    }
  };

  // --------------------------------
  // CHANGE PASSWORD
  // --------------------------------

  const handlePasswordChange = async (e) => {
    e.preventDefault();
    setMessage("");

    if (newPassword !== confirmPassword) {
      setMessage("New password and confirmation do not match.");
      return;
    }

    if (newPassword.length < 8) {
      setMessage("New password must be at least 8 characters.");
      return;
    }

    setLoading(true);

    try {
      const data = await apiRequest("/auth/password", {
        method: "PUT",
        body: JSON.stringify({
          currentPassword,
          newPassword,
        }),
      });

      setMessage(data.message || "Password changed successfully!");

      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
    } catch (error) {
      setMessage(error.message);
    } finally {
      setLoading(false);
    }
  };

  // --------------------------------
  // ENABLE BROWSER NOTIFICATIONS
  // --------------------------------

  const handleEnableNotifications = async () => {
    if (!("Notification" in window)) {
      setMessage("Your browser does not support notifications.");
      return;
    }

    try {
      const permission = await Notification.requestPermission();

      if (permission === "granted") {
        setNotificationsEnabled(true);
        setMessage("Browser notifications enabled successfully!");
      } else {
        setNotificationsEnabled(false);
        setMessage(
          "Notifications were not enabled. Please allow them in browser settings."
        );
      }
    } catch {
      setMessage("Could not enable notifications.");
    }
  };

  // --------------------------------
  // LOAD DATA
  // --------------------------------

  const loadApplicationData = async () => {
  setDataLoading(true);

  try {
    const [
      active,
      archived,
      trashData,
      categoryData,
      tagData,
    ] = await Promise.all([
      apiRequest("/notes"),
      apiRequest("/notes?archived=true"),
      apiRequest("/trash"),
      apiRequest("/categories"),
      apiRequest("/tags"),
    ]);

    setNotes(active);
    setArchivedNotes(archived);
    setTrashNotes(trashData);
    setCategories(categoryData);
    setTags(tagData);
  } catch (error) {
    setMessage(error.message);
  } finally {
    setDataLoading(false);
  }
};

  // --------------------------------
  // CLEAR NOTE FORM
  // --------------------------------

  const clearForm = () => {
    setTitle("");
    setContent("<p></p>");
    setCategoryId("");
    setTagInput("");
    setEditingId(null);
    setReminderAt("");
    setEditorLoadKey((key) => key + 1);
  };

  // --------------------------------
  // CATEGORY MANAGEMENT
  // --------------------------------

  const handleCategorySubmit = async (e) => {
    e.preventDefault();

    const trimmedName = categoryName.trim();

    if (!trimmedName) {
      setMessage("Please enter a category name.");
      return;
    }

    if (trimmedName.length > 50) {
      setMessage("Category name cannot exceed 50 characters.");
      return;
    }

    setCategoryLoading(true);
    setMessage("");

    try {
      if (editingCategoryId) {
        await apiRequest(`/categories/${editingCategoryId}`, {
          method: "PUT",
          body: JSON.stringify({ name: trimmedName }),
        });

        setMessage("Category renamed successfully!");
      } else {
        await apiRequest("/categories", {
          method: "POST",
          body: JSON.stringify({ name: trimmedName }),
        });

        setMessage("Category created successfully!");
      }

      setCategoryName("");
      setEditingCategoryId(null);

      await loadApplicationData();
    } catch (error) {
      setMessage(error.message);
    } finally {
      setCategoryLoading(false);
    }
  };

  const handleEditCategory = (category) => {
    setEditingCategoryId(category.id);
    setCategoryName(category.name);
    setMessage("");
  };

  const cancelCategoryEdit = () => {
    setEditingCategoryId(null);
    setCategoryName("");
  };

  const handleDeleteCategory = async (category) => {
    const confirmed = window.confirm(
      `Delete the category "${category.name}"?\n\nYour notes will not be deleted. They will become uncategorized.`
    );

    if (!confirmed) return;

    setCategoryLoading(true);
    setMessage("");

    try {
      await apiRequest(`/categories/${category.id}`, {
        method: "DELETE",
      });

      if (String(categoryFilter) === String(category.id)) {
        setCategoryFilter("all");
      }

      if (String(categoryId) === String(category.id)) {
        setCategoryId("");
      }

      if (editingCategoryId === category.id) {
        cancelCategoryEdit();
      }

      setMessage(
        `"${category.name}" deleted. Your notes have been kept.`
      );

      await loadApplicationData();
    } catch (error) {
      setMessage(error.message);
    } finally {
      setCategoryLoading(false);
    }
  };

  // --------------------------------
  // TAG MANAGEMENT
  // --------------------------------

  const handleTagSubmit = async (e) => {
    e.preventDefault();

    const trimmedName = tagName.trim();

    if (!trimmedName) {
      setMessage("Please enter a tag name.");
      return;
    }

    if (trimmedName.length > 50) {
      setMessage("Tag name cannot exceed 50 characters.");
      return;
    }

    setTagLoading(true);
    setMessage("");

    try {
      if (editingTagId) {
        await apiRequest(`/tags/${editingTagId}`, {
          method: "PUT",
          body: JSON.stringify({ name: trimmedName }),
        });

        setMessage("Tag renamed successfully!");
      } else {
        await apiRequest("/tags", {
          method: "POST",
          body: JSON.stringify({ name: trimmedName }),
        });

        setMessage("Tag created successfully!");
      }

      setTagName("");
      setEditingTagId(null);

      await loadApplicationData();
    } catch (error) {
      setMessage(error.message);
    } finally {
      setTagLoading(false);
    }
  };

  const handleEditTag = (tag) => {
    setEditingTagId(tag.id);
    setTagName(tag.name);
    setMessage("");
  };

  const cancelTagEdit = () => {
    setEditingTagId(null);
    setTagName("");
  };

  const handleDeleteTag = async (tag) => {
    const confirmed = window.confirm(
      `Delete the tag "${tag.name}"?\n\nThis will remove the tag from your notes, but your notes themselves will not be deleted.`
    );

    if (!confirmed) return;

    setTagLoading(true);
    setMessage("");

    try {
      await apiRequest(`/tags/${tag.id}`, {
        method: "DELETE",
      });

      if (tagFilter.toLowerCase() === tag.name.toLowerCase()) {
        setTagFilter("");
      }

      if (editingTagId === tag.id) {
        cancelTagEdit();
      }

      setMessage(
        `"${tag.name}" deleted. Your notes have been kept.`
      );

      await loadApplicationData();
    } catch (error) {
      setMessage(error.message);
    } finally {
      setTagLoading(false);
    }
  };

  // --------------------------------
  // CREATE / UPDATE NOTE
  // --------------------------------

  const handleSubmit = async (e) => {
    e.preventDefault();

    const editorText = editor?.getText().trim() || "";

    if (!title.trim() || !editorText) {
      setMessage("Please enter a title and content.");
      return;
    }

    setLoading(true);
    setMessage("");

    try {
      const noteTags = tagInput
        .split(",")
        .map((tag) => tag.trim())
        .filter(Boolean);

      const body = {
        title: title.trim(),
        content: editor?.getHTML() || content,
        category_id: categoryId ? Number(categoryId) : null,
        tags: noteTags,
        reminder_at: reminderAt
          ? new Date(reminderAt).toISOString()
          : null,
      };

      await apiRequest(
        editingId ? `/notes/${editingId}` : "/notes",
        {
          method: editingId ? "PUT" : "POST",
          body: JSON.stringify(body),
        }
      );

      setMessage(editingId ? "Note updated!" : "Note created!");

      clearForm();

      await loadApplicationData();

      setPage("notes");
    } catch (error) {
      setMessage(error.message);
    } finally {
      setLoading(false);
    }
  };

  // --------------------------------
  // EDIT NOTE
  // --------------------------------

  const handleEdit = (note) => {
    setTitle(note.title);
    setContent(note.content || "");
    setEditorLoadKey((key) => key + 1);
    setCategoryId(note.category_id ? String(note.category_id) : "");
    setTagInput((note.tags || []).map((tag) => tag.name).join(", "));
    setReminderAt(toDateTimeLocal(note.reminder_at));
    setEditingId(note.id);
    setPage("create");
    setMessage("");
  };

  // --------------------------------
  // MOVE NOTE TO TRASH
  // --------------------------------

  const handleDelete = async (id) => {
    const confirmed = window.confirm(
      "Move this note to Trash?\n\nYou can restore it later from the Trash section."
    );

    if (!confirmed) return;

    try {
      await apiRequest(`/notes/${id}`, {
        method: "DELETE",
      });

      setMessage("Note moved to Trash successfully.");
      await loadApplicationData();
    } catch (error) {
      setMessage(error.message);
    }
  };

  // --------------------------------
  // PIN NOTE
  // --------------------------------

  const handlePin = async (id) => {
    try {
      await apiRequest(`/notes/${id}/pin`, { method: "PATCH" });
      await loadApplicationData();
    } catch (error) {
      setMessage(error.message);
    }
  };

  // --------------------------------
  // FAVORITE NOTE
  // --------------------------------

  const handleFavorite = async (note) => {
    try {
      await apiRequest(`/notes/${note.id}/favorite`, {
        method: "PATCH",
        body: JSON.stringify({
          is_favorite: !note.is_favorite,
        }),
      });

      await loadApplicationData();
    } catch (error) {
      setMessage(error.message);
    }
  };

  // --------------------------------
  // ARCHIVE / RESTORE
  // --------------------------------

  const handleArchive = async (note) => {
    try {
      await apiRequest(`/notes/${note.id}/archive`, {
        method: "PATCH",
        body: JSON.stringify({
          is_archived: !note.is_archived,
        }),
      });

      setMessage(note.is_archived ? "Note restored." : "Note archived.");
      await loadApplicationData();
    } catch (error) {
      setMessage(error.message);
    }
  };

  // --------------------------------
  // RESTORE NOTE FROM TRASH
  // --------------------------------

  const handleRestoreTrash = async (id) => {
    try {
      await apiRequest(`/trash/${id}/restore`, {
        method: "PATCH",
      });

      setMessage("Note restored successfully.");
      await loadApplicationData();
    } catch (error) {
      setMessage(error.message);
    }
  };

  // --------------------------------
  // PERMANENTLY DELETE NOTE
  // --------------------------------

  const handlePermanentDelete = async (id) => {
    const confirmed = window.confirm(
      "Permanently delete this note?\n\nThis action cannot be undone."
    );

    if (!confirmed) return;

    try {
      await apiRequest(`/trash/${id}`, {
        method: "DELETE",
      });

      setMessage("Note permanently deleted.");
      await loadApplicationData();
    } catch (error) {
      setMessage(error.message);
    }
  };

  // --------------------------------
  // EMPTY TRASH
  // --------------------------------

  const handleEmptyTrash = async () => {
    if (trashNotes.length === 0) {
      setMessage("Your Trash is already empty.");
      return;
    }

    const confirmed = window.confirm(
      `Permanently delete all ${trashNotes.length} notes in Trash?\n\nThis action cannot be undone.`
    );

    if (!confirmed) return;

    try {
      await apiRequest("/trash", {
        method: "DELETE",
      });

      setMessage("Trash emptied successfully.");
      await loadApplicationData();
    } catch (error) {
      setMessage(error.message);
    }
  };

  // --------------------------------
  // CATEGORY FILTER
  // --------------------------------

  const categoryNotes = (list) => {
    return list.filter((note) => {
      if (categoryFilter === "all") return true;
      if (categoryFilter === "none") return !note.category_id;

      return String(note.category_id) === categoryFilter;
    });
  };

  // --------------------------------
  // SEARCH AND SORT
  // --------------------------------

  const organizeNotes = (list) => {
    return categoryNotes(list)
      .filter((note) => {
        const term = search.toLowerCase();

        const matchesSearch =
          (note.title || "").toLowerCase().includes(term) ||
          DOMPurify.sanitize(note.content || "", {
            ALLOWED_TAGS: [],
            ALLOWED_ATTR: [],
          }).toLowerCase().includes(term) ||
          (note.category_name || "").toLowerCase().includes(term) ||
          (note.tags || []).some((tag) =>
            tag.name.toLowerCase().includes(term)
          );

        const matchesTag =
          !tagFilter ||
          (note.tags || []).some(
            (tag) => tag.name.toLowerCase() === tagFilter.toLowerCase()
          );

        return matchesSearch && matchesTag;
      })
      .sort((a, b) => {
        if (sortBy === "newest") {
          return new Date(b.created_at) - new Date(a.created_at);
        }

        if (sortBy === "oldest") {
          return new Date(a.created_at) - new Date(b.created_at);
        }

        if (sortBy === "az") {
          return a.title.localeCompare(b.title);
        }

        if (sortBy === "za") {
          return b.title.localeCompare(a.title);
        }

        return 0;
      });
  };

  const activeNotes = organizeNotes(notes);

  const favoriteNotes = organizeNotes(
    notes.filter((note) => note.is_favorite)
  );

  const pinnedNotes = organizeNotes(
    notes.filter((note) => note.is_pinned)
  );

  const archived = organizeNotes(archivedNotes);

  // Trash uses sorting but is independent of the active category and tag filters.
  const organizedTrash = [...trashNotes].filter((note) => {
    const term = search.toLowerCase();

    return (
      !term ||
      (note.title || "").toLowerCase().includes(term) ||
      DOMPurify.sanitize(note.content || "", {
        ALLOWED_TAGS: [],
        ALLOWED_ATTR: [],
      }).toLowerCase().includes(term)
    );
  }).sort((a, b) => {
    if (sortBy === "newest") {
      return new Date(b.created_at) - new Date(a.created_at);
    }

    if (sortBy === "oldest") {
      return new Date(a.created_at) - new Date(b.created_at);
    }

    if (sortBy === "az") {
      return (a.title || "").localeCompare(b.title || "");
    }

    if (sortBy === "za") {
      return (b.title || "").localeCompare(a.title || "");
    }

    return 0;
  });

  const allTags = useMemo(() => {
    return tags.map((tag) => tag.name).sort();
  }, [tags]);

  // --------------------------------
  // DASHBOARD STATISTICS
  // --------------------------------

  const stats = [
    { label: "Total Notes", value: notes.length, icon: "📝" },
    {
      label: "Favorites",
      value: notes.filter((n) => n.is_favorite).length,
      icon: "⭐",
    },
    {
      label: "Pinned",
      value: notes.filter((n) => n.is_pinned).length,
      icon: "📌",
    },
    {
      label: "Archived",
      value: archivedNotes.length,
      icon: "📦",
    },
  ];

  // --------------------------------
  // AUTH SCREEN
  // --------------------------------

  if (!token || !user) {
    return (
      <div className="auth-page">
        <div className="auth-card">
          <div className="auth-logo">✦</div>
          <h1>NoteSpace</h1>

          <p className="auth-subtitle">
            Your thoughts, organized beautifully.
          </p>

          <div className="auth-tabs">
            <button
              className={authMode === "login" ? "selected" : ""}
              onClick={() => {
                setAuthMode("login");
                setMessage("");
              }}
            >
              Login
            </button>

            <button
              className={authMode === "register" ? "selected" : ""}
              onClick={() => {
                setAuthMode("register");
                setMessage("");
              }}
            >
              Register
            </button>
          </div>

          <form onSubmit={handleAuth}>
            {authMode === "register" && (
              <>
                <label>Full Name</label>
                <input
                  value={authName}
                  onChange={(e) => setAuthName(e.target.value)}
                  placeholder="Your name"
                  required
                />
              </>
            )}

            <label>Email Address</label>
            <input
              type="email"
              value={authEmail}
              onChange={(e) => setAuthEmail(e.target.value)}
              placeholder="you@example.com"
              required
            />

            <label>Password</label>
            <input
              type="password"
              value={authPassword}
              onChange={(e) => setAuthPassword(e.target.value)}
              placeholder="At least 8 characters"
              minLength={8}
              required
            />

            <button
              className="primary-button auth-submit"
              disabled={loading}
            >
              {loading
                ? "Please wait..."
                : authMode === "login"
                ? "Login to Account"
                : "Create Account"}
            </button>
          </form>

          {message && <p className="message">{message}</p>}
        </div>
      </div>
    );
  }

  // --------------------------------
  // MAIN APPLICATION
  // --------------------------------

  return (
    <div className={`workspace ${darkMode ? "dark" : ""}`}>
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-icon">✦</span>
          <span>NoteSpace</span>
        </div>

        <p className="sidebar-label">WORKSPACE</p>

        <nav aria-label="Main navigation">
          <button
            className={page === "dashboard" ? "nav-active" : ""}
            onClick={() => setPage("dashboard")}
          >
            <span>▦</span> Dashboard
          </button>

          <button
            className={page === "notes" ? "nav-active" : ""}
            onClick={() => setPage("notes")}
          >
            <span>📝</span> All Notes
            <span className="nav-count">{notes.length}</span>
          </button>

          <button
            className={page === "favorites" ? "nav-active" : ""}
            onClick={() => setPage("favorites")}
          >
            <span>⭐</span> Favorites
          </button>

          <button
            className={page === "pinned" ? "nav-active" : ""}
            onClick={() => setPage("pinned")}
          >
            <span>📌</span> Pinned
          </button>

          <button
            className={page === "archived" ? "nav-active" : ""}
            onClick={() => setPage("archived")}
          >
            <span>📦</span> Archive
            <span className="nav-count">{archivedNotes.length}</span>
          </button>

          <button
            className={page === "trash" ? "nav-active" : ""}
            onClick={() => setPage("trash")}
          >
            <span>🗑️</span> Trash
            <span className="nav-count">{trashNotes.length}</span>
          </button>

          <button
            className={page === "create" ? "nav-active" : ""}
            onClick={() => {
              clearForm();
              setPage("create");
              setMessage("");
            }}
          >
            <span>＋</span> New Note
          </button>
          <button
  className={page === "calendar" ? "nav-active" : ""}
  onClick={() => setPage("calendar")}
>
  <span>📅</span> Calendar
</button>
        </nav>

        <p className="sidebar-label category-heading">CATEGORIES</p>

        <div className="sidebar-categories">
          {categories.map((category) => (
            <button
              key={category.id}
              onClick={() => {
                setCategoryFilter(String(category.id));
                setPage("notes");
              }}
            >
              <span>●</span> {category.name}
            </button>
          ))}
        </div>

        <div className="sidebar-bottom">
          <button
  className={page === "settings" ? "nav-active" : ""}
  onClick={() => setPage("settings")}
>
  <span>⚙</span>
  <span>Settings</span>
</button>
          <div className="profile">
            <div className="avatar">
              {user.name?.charAt(0).toUpperCase()}
            </div>

            <div className="profile-info">
              <strong>{user.name}</strong>
              <small>{user.email}</small>
            </div>
          </div>

          <button className="logout-button" onClick={logout}>
            ↪ Log out
          </button>
        </div>
      </aside>

      <main className="main-content">
        <div className="topbar">
          <div>
            <p className="eyebrow">YOUR PERSONAL WORKSPACE</p>

            <h1>
              {page === "dashboard" && "Dashboard"}
              {page === "notes" && "All Notes"}
              {page === "calendar" && "Calendar"}
              {page === "favorites" && "Favorites"}
              {page === "pinned" && "Pinned Notes"}
              {page === "archived" && "Archived Notes"}
              {page === "trash" && "Trash"}
              {page === "create" &&
                (editingId ? "Edit Note" : "Create Note")}
              {page === "settings" && "Settings"}
            </h1>
          </div>

          <div className="topbar-actions">
            <button
              className="theme-button"
              onClick={() => setDarkMode(!darkMode)}
              title="Toggle theme"
            >
              {darkMode ? "☀ Light" : "☾ Dark"}
            </button>

            <button
              className="primary-button"
              onClick={() => {
                clearForm();
                setPage("create");
                setMessage("");
              }}
            >
              + New Note
            </button>
          </div>
        </div>

        {message && (
          <div className="app-message">
            {message}
            <button
  onClick={() => setMessage("")}
  aria-label="Dismiss message"
  title="Dismiss message"
>
  ×
</button>
          </div>
        )}
        {dataLoading && (
  <div className="data-loading-indicator" role="status">
    <span className="loading-spinner"></span>
    <span>Syncing your workspace...</span>
  </div>
)}

        {/* DASHBOARD */}

        {page === "dashboard" && (
          <>
            <section className="welcome-panel">
              <div>
                <p>Welcome back, {user.name} 👋</p>
                <h2>Make space for your ideas.</h2>
                <span>
                  Capture, organize, and revisit your thoughts.
                </span>
              </div>

              <button
                className="welcome-button"
                onClick={() => {
                  clearForm();
                  setPage("create");
                }}
              >
                Create a note →
              </button>
            </section>

            <section className="stats-grid">
              {stats.map((stat) => (
                <div className="stat-card" key={stat.label}>
                  <div className="stat-icon">{stat.icon}</div>
                  <p>{stat.label}</p>
                  <h2>{stat.value}</h2>
                </div>
              ))}
            </section>

            <div className="section-heading">
              <div>
                <h2>Recent Notes</h2>
                <p>Your latest thoughts and ideas</p>
              </div>
                          <UpcomingReminders
              notes={notes}
              onOpenNote={handleEdit}
            />
              <button
                className="text-button"
                onClick={() => setPage("notes")}
              >
                View all →
              </button>
            </div>

            <NoteGrid
              notes={organizeNotes(notes).slice(0, 4)}
              onEdit={handleEdit}
              onDelete={handleDelete}
              onPin={handlePin}
              onFavorite={handleFavorite}
              onArchive={handleArchive}
            />
          </>
        )}

        {/* NOTE LIST PAGES */}

        {["notes", "favorites", "pinned", "archived"].includes(page) && (
          <>
            <div className="filters-panel">
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search notes, categories or tags..."
              />

              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
              >
                <option value="all">All Categories</option>
                <option value="none">No Category</option>

                {categories.map((category) => (
                  <option key={category.id} value={category.id}>
                    {category.name}
                  </option>
                ))}
              </select>

              <select
                value={tagFilter}
                onChange={(e) => setTagFilter(e.target.value)}
              >
                <option value="">All Tags</option>

                {allTags.map((tag) => (
                  <option key={tag} value={tag}>
                    {tag}
                  </option>
                ))}
              </select>

              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value)}
              >
                <option value="newest">Newest</option>
                <option value="oldest">Oldest</option>
                <option value="az">Title A-Z</option>
                <option value="za">Title Z-A</option>
              </select>
            </div>

            <NoteGrid
              notes={
                page === "favorites"
                  ? favoriteNotes
                  : page === "pinned"
                  ? pinnedNotes
                  : page === "archived"
                  ? archived
                  : activeNotes
              }
              onEdit={handleEdit}
              onDelete={handleDelete}
              onPin={handlePin}
              onFavorite={handleFavorite}
              onArchive={handleArchive}
              archived={page === "archived"}
            />
          </>
        )}

{/* CALENDAR PAGE */}

{page === "calendar" && (
  <CalendarView
    notes={[...notes, ...archivedNotes]}
    onOpenNote={handleEdit}
  />
)}

        {/* TRASH PAGE */}

        {page === "trash" && (
          <section className="trash-page">
            <div className="section-heading">
              <div>
                <h2>Deleted Notes</h2>
                <p>
                  Notes in Trash can be restored or permanently deleted.
                </p>
              </div>

              <button
                className="danger-action"
                onClick={handleEmptyTrash}
                disabled={trashNotes.length === 0}
              >
                Empty Trash
              </button>
            </div>

            <TrashGrid
              notes={organizedTrash}
              onRestore={handleRestoreTrash}
              onPermanentDelete={handlePermanentDelete}
            />
          </section>
        )}

        {/* CREATE / EDIT NOTE */}

        {page === "create" && (
          <section className="editor-card">
            <form onSubmit={handleSubmit}>
              <label>Note Title</label>

              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Give your note a title"
                required
              />

              <label>Note Content</label>

              <div className="rich-editor">
                <div className="rich-editor-toolbar">
                  <button
                    type="button"
                    className={
                      editor?.isActive("bold") ? "toolbar-active" : ""
                    }
                    onClick={() =>
                      editor?.chain().focus().toggleBold().run()
                    }
                    disabled={!editor}
                    title="Bold"
                  >
                    <strong>B</strong>
                  </button>

                  <button
                    type="button"
                    className={
                      editor?.isActive("italic") ? "toolbar-active" : ""
                    }
                    onClick={() =>
                      editor?.chain().focus().toggleItalic().run()
                    }
                    disabled={!editor}
                    title="Italic"
                  >
                    <em>I</em>
                  </button>

                  <button
                    type="button"
                    className={
                      editor?.isActive("underline") ? "toolbar-active" : ""
                    }
                    onClick={() =>
                      editor?.chain().focus().toggleUnderline().run()
                    }
                    disabled={!editor}
                    title="Underline"
                  >
                    <u>U</u>
                  </button>

                  <button
                    type="button"
                    className={
                      editor?.isActive("strike") ? "toolbar-active" : ""
                    }
                    onClick={() =>
                      editor?.chain().focus().toggleStrike().run()
                    }
                    disabled={!editor}
                    title="Strikethrough"
                  >
                    <s>S</s>
                  </button>

                  <span className="toolbar-divider" />

                  <button
                    type="button"
                    className={
                      editor?.isActive("heading", { level: 1 })
                        ? "toolbar-active"
                        : ""
                    }
                    onClick={() =>
                      editor
                        ?.chain()
                        .focus()
                        .toggleHeading({ level: 1 })
                        .run()
                    }
                    disabled={!editor}
                    title="Heading 1"
                  >
                    H1
                  </button>

                  <button
                    type="button"
                    className={
                      editor?.isActive("heading", { level: 2 })
                        ? "toolbar-active"
                        : ""
                    }
                    onClick={() =>
                      editor
                        ?.chain()
                        .focus()
                        .toggleHeading({ level: 2 })
                        .run()
                    }
                    disabled={!editor}
                    title="Heading 2"
                  >
                    H2
                  </button>

                  <button
                    type="button"
                    className={
                      editor?.isActive("paragraph") ? "toolbar-active" : ""
                    }
                    onClick={() =>
                      editor?.chain().focus().setParagraph().run()
                    }
                    disabled={!editor}
                    title="Paragraph"
                  >
                    ¶
                  </button>

                  <span className="toolbar-divider" />

                  <button
                    type="button"
                    className={
                      editor?.isActive("bulletList") ? "toolbar-active" : ""
                    }
                    onClick={() =>
                      editor?.chain().focus().toggleBulletList().run()
                    }
                    disabled={!editor}
                    title="Bullet list"
                  >
                    • List
                  </button>

                  <button
                    type="button"
                    className={
                      editor?.isActive("orderedList") ? "toolbar-active" : ""
                    }
                    onClick={() =>
                      editor?.chain().focus().toggleOrderedList().run()
                    }
                    disabled={!editor}
                    title="Numbered list"
                  >
                    1. List
                  </button>

                  <span className="toolbar-divider" />

                  <button
                    type="button"
                    className={
                      editor?.isActive("link") ? "toolbar-active" : ""
                    }
                    onClick={() => {
                      if (!editor) return;

                      const previousUrl =
                        editor.getAttributes("link").href || "";

                      const url = window.prompt(
                        "Enter a URL:",
                        previousUrl
                      );

                      if (url === null) return;

                      if (url.trim() === "") {
                        editor
                          .chain()
                          .focus()
                          .extendMarkRange("link")
                          .unsetLink()
                          .run();

                        return;
                      }

                      editor
                        .chain()
                        .focus()
                        .extendMarkRange("link")
                        .setLink({ href: url.trim() })
                        .run();
                    }}
                    disabled={!editor}
                    title="Add or edit link"
                  >
                    Link
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      editor?.chain().focus().unsetLink().run()
                    }
                    disabled={!editor || !editor.isActive("link")}
                    title="Remove link"
                  >
                    Unlink
                  </button>
                </div>

                <EditorContent
                  editor={editor}
                  className="rich-editor-content"
                />
              </div>

              <small>
                Use the toolbar to format your note. Select text before
                applying formatting or adding a link.
              </small>

              <label>Category</label>

              <select
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
              >
                <option value="">No Category</option>

                {categories.map((category) => (
                  <option key={category.id} value={category.id}>
                    {category.name}
                  </option>
                ))}
              </select>

              <label>Tags</label>

              <input
                value={tagInput}
                onChange={(e) => setTagInput(e.target.value)}
                placeholder="Study, JavaScript, Important"
              />

              <small>Separate tags with commas.</small>

              <label>Set Reminder</label>

              <div className="reminder-input-group">
  <input
    type="datetime-local"
    value={reminderAt}
    onChange={(e) => setReminderAt(e.target.value)}
    min={new Date().toISOString().slice(0, 16)}
  />

  {reminderAt && (
    <button
      type="button"
      className="clear-reminder-button"
      onClick={() => setReminderAt("")}
    >
      Clear Reminder ✕
    </button>
  )}
</div>

              <small>
                Choose when you want to be reminded about this note.
                Leave empty if you don't need a reminder.
              </small>

              <div className="editor-actions">
                <button
                  type="submit"
                  className="primary-button"
                  disabled={loading || !editor}
                >
                  {loading
                    ? "Saving..."
                    : editingId
                    ? "Update Note"
                    : "Save Note"}
                </button>

                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => {
                    clearForm();
                    setPage("notes");
                    setMessage("");
                  }}
                >
                  Cancel
                </button>
              </div>
            </form>
          </section>
        )}

        {/* SETTINGS */}

        {page === "settings" && (
          <div className="settings-page">
            {/* PROFILE SETTINGS */}

            <section className="settings-card">
              <h2>Profile Information</h2>
              <p>Manage your personal account details.</p>

              <form onSubmit={handleProfileUpdate}>
                <div className="setting-row">
                  <div>
                    <strong>Full Name</strong>
                    <small>
                      Update the name displayed in your workspace.
                    </small>
                  </div>

                  <input
                    type="text"
                    value={profileName}
                    onChange={(e) => setProfileName(e.target.value)}
                    placeholder="Your full name"
                    required
                  />
                </div>

                <div className="setting-row">
                  <div>
                    <strong>Email Address</strong>
                    <small>Update your account email.</small>
                  </div>

                  <input
                    type="email"
                    value={profileEmail}
                    onChange={(e) => setProfileEmail(e.target.value)}
                    placeholder="you@example.com"
                    required
                  />
                </div>

                <button
                  className="primary-button"
                  disabled={loading}
                >
                  {loading ? "Saving..." : "Save Profile"}
                </button>
              </form>
            </section>

            {/* CATEGORY MANAGEMENT */}

            <section className="settings-card">
              <h2>Category Management</h2>
              <p>
                Create, rename, and organize your personal note categories.
              </p>

              <form onSubmit={handleCategorySubmit}>
                <div className="setting-row">
                  <div>
                    <strong>
                      {editingCategoryId
                        ? "Rename Category"
                        : "New Category"}
                    </strong>

                    <small>
                      Category names can contain up to 50 characters.
                    </small>
                  </div>

                  <input
                    type="text"
                    value={categoryName}
                    onChange={(e) => setCategoryName(e.target.value)}
                    placeholder="Enter category name"
                    maxLength={50}
                    required
                  />
                </div>

                <div className="editor-actions">
                  <button
                    type="submit"
                    className="primary-button"
                    disabled={categoryLoading}
                  >
                    {categoryLoading
                      ? "Saving..."
                      : editingCategoryId
                      ? "Save Changes"
                      : "Add Category"}
                  </button>

                  {editingCategoryId && (
                    <button
                      type="button"
                      className="secondary-button"
                      onClick={cancelCategoryEdit}
                      disabled={categoryLoading}
                    >
                      Cancel
                    </button>
                  )}
                </div>
              </form>

              <div className="category-management-list">
                <h3>Your Categories ({categories.length})</h3>

                {categories.length === 0 ? (
                  <p>No categories yet. Create your first category above.</p>
                ) : (
                  categories.map((category) => (
                    <div
                      className="setting-row"
                      key={category.id}
                    >
                      <div>
                        <strong>● {category.name}</strong>
                      </div>

                      <div className="editor-actions">
                        <button
                          type="button"
                          className="secondary-button"
                          onClick={() => handleEditCategory(category)}
                          disabled={categoryLoading}
                        >
                          Rename
                        </button>

                        <button
                          type="button"
                          className="danger-action"
                          onClick={() => handleDeleteCategory(category)}
                          disabled={categoryLoading}
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </section>

            {/* TAG MANAGEMENT */}

            <section className="settings-card">
              <h2>Tag Management</h2>
              <p>
                Create, rename, and manage the tags used to organize your notes.
              </p>

              <form onSubmit={handleTagSubmit}>
                <div className="setting-row">
                  <div>
                    <strong>
                      {editingTagId ? "Rename Tag" : "New Tag"}
                    </strong>

                    <small>
                      Tag names can contain up to 50 characters.
                    </small>
                  </div>

                  <input
                    type="text"
                    value={tagName}
                    onChange={(e) => setTagName(e.target.value)}
                    placeholder="Enter tag name"
                    maxLength={50}
                    required
                  />
                </div>

                <div className="editor-actions">
                  <button
                    type="submit"
                    className="primary-button"
                    disabled={tagLoading}
                  >
                    {tagLoading
                      ? "Saving..."
                      : editingTagId
                      ? "Save Changes"
                      : "Add Tag"}
                  </button>

                  {editingTagId && (
                    <button
                      type="button"
                      className="secondary-button"
                      onClick={cancelTagEdit}
                      disabled={tagLoading}
                    >
                      Cancel
                    </button>
                  )}
                </div>
              </form>

              <div className="category-management-list">
                <h3>Your Tags ({tags.length})</h3>

                {tags.length === 0 ? (
                  <p>
                    No tags yet. Add a tag above or create one while writing a note.
                  </p>
                ) : (
                  tags.map((tag) => (
                    <div
                      className="setting-row"
                      key={tag.id}
                    >
                      <div>
                        <strong>#{tag.name}</strong>
                        <small>
                          Used in {tag.note_count}{" "}
                          {tag.note_count === 1 ? "note" : "notes"}
                        </small>
                      </div>

                      <div className="editor-actions">
                        <button
                          type="button"
                          className="secondary-button"
                          onClick={() => handleEditTag(tag)}
                          disabled={tagLoading}
                        >
                          Rename
                        </button>

                        <button
                          type="button"
                          className="danger-action"
                          onClick={() => handleDeleteTag(tag)}
                          disabled={tagLoading}
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </section>

            {/* PASSWORD SETTINGS */}

            <section className="settings-card">
              <h2>Security</h2>
              <p>
                Keep your account secure by updating your password.
              </p>

              <form onSubmit={handlePasswordChange}>
                <div className="setting-row">
                  <div>
                    <strong>Current Password</strong>
                  </div>

                  <input
                    type="password"
                    value={currentPassword}
                    onChange={(e) =>
                      setCurrentPassword(e.target.value)
                    }
                    placeholder="Enter current password"
                    required
                  />
                </div>

                <div className="setting-row">
                  <div>
                    <strong>New Password</strong>
                    <small>At least 8 characters.</small>
                  </div>

                  <input
                    type="password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Enter new password"
                    minLength={8}
                    required
                  />
                </div>

                <div className="setting-row">
                  <div>
                    <strong>Confirm New Password</strong>
                  </div>

                  <input
                    type="password"
                    value={confirmPassword}
                    onChange={(e) =>
                      setConfirmPassword(e.target.value)
                    }
                    placeholder="Confirm new password"
                    minLength={8}
                    required
                  />
                </div>

                <button
                  className="primary-button"
                  disabled={loading}
                >
                  {loading ? "Updating..." : "Change Password"}
                </button>
              </form>
            </section>

            {/* APPEARANCE SETTINGS */}

            <section className="settings-card">
              <h2>Appearance</h2>
              <p>Choose how your workspace looks.</p>

              <div className="setting-row">
                <div>
                  <strong>Dark Mode</strong>
                  <small>
                    Use a darker appearance for your workspace.
                  </small>
                </div>

                <button
                  type="button"
                  className={`toggle ${darkMode ? "toggle-on" : ""}`}
                  onClick={() => setDarkMode(!darkMode)}
                >
                  <span />
                </button>
              </div>
            </section>

            {/* NOTIFICATION SETTINGS */}

            <section className="settings-card">
              <h2>Notifications</h2>

              <p>
                Receive browser notifications when your note reminders are due.
              </p>

              <div className="setting-row">
                <div>
                  <strong>Browser Notifications</strong>

                  <small>
                    {notificationsEnabled
                      ? "Notifications are enabled."
                      : "Notifications are currently disabled."}
                  </small>
                </div>

                <button
                  type="button"
                  className="primary-button"
                  onClick={handleEnableNotifications}
                  disabled={notificationsEnabled}
                >
                  {notificationsEnabled
                    ? "Enabled"
                    : "Enable Notifications"}
                </button>
              </div>
            </section>

            {/* ACCOUNT ACTIONS */}

            <section className="settings-card">
              <h2>Account</h2>
              <p>Signed in as {user.email}</p>

              <button
                className="logout-button"
                onClick={logout}
              >
                Log out of your account
              </button>
            </section>
          </div>
        )}
      </main>
    </div>
  );
}

// ------------------------------------
// REUSABLE NOTE GRID COMPONENT
// ------------------------------------

function NoteGrid({
  notes,
  onEdit,
  onDelete,
  onPin,
  onFavorite,
  onArchive,
  archived = false,
}) {
  if (!notes.length) {
    return (
      <div className="empty-state">
        <div>📝</div>
        <h3>No notes found</h3>
        <p>Your notes will appear here.</p>
      </div>
    );
  }

  return (
    <div className="note-grid">
      {notes.map((note) => (
        <article className="modern-note-card" key={note.id}>
          <div className="modern-note-top">
            <span className="note-category-label">
              {note.category_name || "Uncategorized"}
            </span>

            <div className="note-symbols">
              {note.is_pinned && <span title="Pinned">📌</span>}
              {note.is_favorite && <span title="Favorite">⭐</span>}
            </div>
          </div>

          <h3>{note.title}</h3>

          <div
            className="modern-note-content note-rich-preview"
            dangerouslySetInnerHTML={{
              __html: DOMPurify.sanitize(note.content || ""),
            }}
          />

          <div className="modern-tags">
            {(note.tags || []).map((tag) => (
              <span key={tag.id}>{tag.name}</span>
            ))}
          </div>

          <small className="modern-date">
            {new Date(note.created_at).toLocaleDateString()}
          </small>

          {note.reminder_at && (
            <div className="note-reminder">
              🔔 Reminder:{" "}
              {new Date(note.reminder_at).toLocaleString()}
            </div>
          )}

          <div className="modern-note-actions">
            {!archived && (
              <>
                <button onClick={() => onEdit(note)}>
                  Edit
                </button>

                <button onClick={() => onPin(note.id)}>
                  {note.is_pinned ? "Unpin" : "Pin"}
                </button>

                <button onClick={() => onFavorite(note)}>
                  {note.is_favorite ? "★" : "☆"}
                </button>

                <button onClick={() => onArchive(note)}>
                  Archive
                </button>
              </>
            )}

            {archived && (
              <button onClick={() => onArchive(note)}>
                Restore
              </button>
            )}

            <button
              className="danger-action"
              onClick={() => onDelete(note.id)}
            >
              Delete
            </button>
          </div>
        </article>
      ))}
    </div>
  );
}

// ------------------------------------
// TRASH GRID COMPONENT
// ------------------------------------

function TrashGrid({
  notes,
  onRestore,
  onPermanentDelete,
}) {
  if (!notes.length) {
    return (
      <div className="empty-state">
        <div>🗑️</div>
        <h3>Your Trash is empty</h3>
        <p>Notes you delete will appear here.</p>
      </div>
    );
  }

  return (
    <div className="note-grid">
      {notes.map((note) => (
        <article className="modern-note-card" key={note.id}>
          <div className="modern-note-top">
            <span className="note-category-label">
              {note.category_name || "Uncategorized"}
            </span>

            <div className="note-symbols">
              <span title="Deleted note">🗑️</span>
            </div>
          </div>

          <h3>{note.title}</h3>

          <div
            className="modern-note-content note-rich-preview"
            dangerouslySetInnerHTML={{
              __html: DOMPurify.sanitize(note.content || ""),
            }}
          />

          <div className="modern-tags">
            {(note.tags || []).map((tag) => (
              <span key={tag.id}>{tag.name}</span>
            ))}
          </div>

          <small className="modern-date">
            Created: {new Date(note.created_at).toLocaleDateString()}
          </small>

          {note.reminder_at && (
            <div className="note-reminder">
              🔔 Reminder:{" "}
              {new Date(note.reminder_at).toLocaleString()}
            </div>
          )}

          <div className="modern-note-actions">
            <button onClick={() => onRestore(note.id)}>
              Restore
            </button>

            <button
              className="danger-action"
              onClick={() => onPermanentDelete(note.id)}
            >
              Delete Permanently
            </button>
          </div>
        </article>
      ))}
    </div>
  );
}

function CalendarView({ notes, onOpenNote }) {
  const [currentMonth, setCurrentMonth] = useState(() => {
    const today = new Date();
    return new Date(today.getFullYear(), today.getMonth(), 1);
  });

  const [selectedDate, setSelectedDate] = useState(() => {
    const today = new Date();

    return [
      today.getFullYear(),
      String(today.getMonth() + 1).padStart(2, "0"),
      String(today.getDate()).padStart(2, "0"),
    ].join("-");
  });

  const getDateKey = (date) => {
    return [
      date.getFullYear(),
      String(date.getMonth() + 1).padStart(2, "0"),
      String(date.getDate()).padStart(2, "0"),
    ].join("-");
  };

  const reminders = notes.filter((note) => note.reminder_at);

  // Remove duplicates if any note appears in both lists.
  const uniqueReminders = [
    ...new Map(reminders.map((note) => [String(note.id), note])).values(),
  ];

  const remindersByDate = {};

  uniqueReminders.forEach((note) => {
    const date = new Date(note.reminder_at);

    if (Number.isNaN(date.getTime())) return;

    const key = getDateKey(date);

    if (!remindersByDate[key]) {
      remindersByDate[key] = [];
    }

    remindersByDate[key].push(note);
  });

  const year = currentMonth.getFullYear();
  const month = currentMonth.getMonth();

  const firstDay = new Date(year, month, 1);
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  // Make Monday the first day of the week.
  const startingDay = (firstDay.getDay() + 6) % 7;

  const calendarDays = [];

  for (let i = 0; i < startingDay; i++) {
    calendarDays.push(null);
  }

  for (let day = 1; day <= daysInMonth; day++) {
    calendarDays.push(new Date(year, month, day));
  }

  while (calendarDays.length % 7 !== 0) {
    calendarDays.push(null);
  }

  const todayKey = getDateKey(new Date());

  const selectedReminders = remindersByDate[selectedDate] || [];

  const changeMonth = (amount) => {
    setCurrentMonth(
      new Date(year, month + amount, 1)
    );
  };

  const goToToday = () => {
    const today = new Date();

    setCurrentMonth(
      new Date(today.getFullYear(), today.getMonth(), 1)
    );

    setSelectedDate(getDateKey(today));
  };

  return (
    <section className="calendar-page">
      <div className="calendar-card">
        <div className="calendar-header">
          <div>
            <h2>
              {currentMonth.toLocaleDateString("en-US", {
                month: "long",
                year: "numeric",
              })}
            </h2>

            <p>
              {uniqueReminders.length} scheduled reminders
            </p>
          </div>

          <div className="calendar-navigation">
            <button onClick={() => changeMonth(-1)}>
              ←
            </button>

            <button onClick={goToToday}>
              Today
            </button>

            <button onClick={() => changeMonth(1)}>
              →
            </button>
          </div>
        </div>

        <div className="calendar-grid">
          {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map(
            (day) => (
              <div className="calendar-weekday" key={day}>
                {day}
              </div>
            )
          )}

          {calendarDays.map((date, index) => {
            if (!date) {
              return (
                <div
                  className="calendar-day empty"
                  key={`empty-${index}`}
                />
              );
            }

            const dateKey = getDateKey(date);
            const hasReminders =
              (remindersByDate[dateKey] || []).length > 0;

            return (
              <button
                key={dateKey}
                className={[
                  "calendar-day",
                  dateKey === todayKey ? "today" : "",
                  dateKey === selectedDate ? "selected" : "",
                  hasReminders ? "has-reminders" : "",
                ].filter(Boolean).join(" ")}
                onClick={() => setSelectedDate(dateKey)}
              >
                <span>{date.getDate()}</span>

                {hasReminders && (
                  <span className="calendar-dot" />
                )}
              </button>
            );
          })}
        </div>

        <div className="calendar-legend">
          <span>
            <i className="today-dot" /> Today
          </span>

          <span>
            <i className="reminder-dot" /> Has reminders
          </span>
        </div>
      </div>

      <div className="calendar-reminders">
        <div className="section-heading">
          <div>
            <h2>Scheduled Reminders</h2>

            <p>
              {new Date(
                `${selectedDate}T12:00:00`
              ).toLocaleDateString("en-US", {
                weekday: "long",
                day: "numeric",
                month: "long",
                year: "numeric",
              })}
            </p>
          </div>
        </div>

        {selectedReminders.length === 0 ? (
          <div className="empty-state">
            <div>🔔</div>
            <h3>No reminders for this date</h3>
            <p>Select another date to view its reminders.</p>
          </div>
        ) : (
          <div className="calendar-reminder-list">
            {selectedReminders
              .sort(
                (a, b) =>
                  new Date(a.reminder_at) -
                  new Date(b.reminder_at)
              )
              .map((note) => (
                <div
                  className="calendar-reminder-item"
                  key={note.id}
                >
                  <div className="calendar-reminder-info">
  <strong>{note.title || "Untitled Note"}</strong>

  <small>
    {new Date(note.reminder_at).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    })}
  </small>

  <span
    className={`reminder-status ${
      note.reminder_sent
        ? "completed"
        : new Date(note.reminder_at) < new Date()
        ? "overdue"
        : "upcoming"
    }`}
  >
    {note.reminder_sent
      ? "Completed"
      : new Date(note.reminder_at) < new Date()
      ? "Overdue"
      : "Upcoming"}
  </span>
</div>

                  <button
                    className="secondary-button"
                    onClick={() => onOpenNote(note)}
                  >
                    Open Note
                  </button>
                </div>
              ))}
          </div>
        )}
      </div>
    </section>
  );
}
function UpcomingReminders({ notes, onOpenNote }) {
  const now = new Date();

  const upcomingReminders = notes
    .filter((note) => {
      if (!note.reminder_at) return false;

      const reminderDate = new Date(note.reminder_at);

      return (
  !Number.isNaN(reminderDate.getTime()) &&
  note.reminder_sent !== true
);
    })
    .sort(
      (a, b) =>
        new Date(a.reminder_at) - new Date(b.reminder_at)
    )
    .slice(0, 5);

  return (
    <section className="upcoming-reminders">
      <div className="section-heading">
        <div>
          <h2>Upcoming Reminders 🔔</h2>
          <p>Your next scheduled reminders</p>
        </div>

        <span className="reminder-count">
          {upcomingReminders.length} upcoming
        </span>
      </div>

      {upcomingReminders.length === 0 ? (
        <div className="upcoming-empty">
          <div>📅</div>
          <h3>No upcoming reminders</h3>
          <p>
            Set a reminder while creating or editing a note.
          </p>
        </div>
      ) : (
        <div className="upcoming-reminder-list">
          {upcomingReminders.map((note) => (
            <div
              className="upcoming-reminder-item"
              key={note.id}
            >
              <div className="upcoming-reminder-info">
                <div className="reminder-title-row">
  <strong>{note.title || "Untitled Note"}</strong>

  <span
    className={`reminder-status ${
      new Date(note.reminder_at) < new Date()
        ? "overdue"
        : "upcoming"
    }`}
  >
    {new Date(note.reminder_at) < new Date()
      ? "Overdue"
      : "Upcoming"}
  </span>
</div>

                <span>
                  📅{" "}
                  {new Date(note.reminder_at).toLocaleDateString(
                    undefined,
                    {
                      day: "numeric",
                      month: "short",
                      year: "numeric",
                    }
                  )}
                </span>

                <span>
                  🕒{" "}
                  {new Date(note.reminder_at).toLocaleTimeString(
                    undefined,
                    {
                      hour: "2-digit",
                      minute: "2-digit",
                    }
                  )}
                </span>
              </div>

              <button
                className="secondary-button"
                onClick={() => onOpenNote(note)}
              >
                Open Note →
              </button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

export default App;
