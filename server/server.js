
const express = require("express");
const { Pool } = require("pg");
const cors = require("cors");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
require("dotenv").config();

const app = express();

const allowedOrigins = [
  "http://localhost:5173",
  process.env.CLIENT_URL,
].filter(Boolean);

app.use(cors({
  origin: allowedOrigins,
}));
app.use(express.json());

const pool = new Pool({
  user: process.env.DB_USER,
  host: process.env.DB_HOST,
  database: process.env.DB_NAME,
  password: process.env.DB_PASSWORD,
  port: process.env.DB_PORT,
  ssl: process.env.NODE_ENV === "production"
    ? { rejectUnauthorized: false }
    : false,
});

const JWT_SECRET = process.env.JWT_SECRET;

if (!JWT_SECRET) {
  throw new Error("JWT_SECRET is missing from .env");
}

// ------------------------------------
// HELPER FUNCTIONS
// ------------------------------------

const validId = (id) =>
  /^\d+$/.test(String(id)) && Number(id) > 0;

const isValidReminder = (value) => {
  if (value === null || value === "") return true;

  return (
    typeof value === "string" &&
    Number.isFinite(Date.parse(value))
  );
};

const createToken = (user) => {
  return jwt.sign(
    { id: user.id, email: user.email },
    JWT_SECRET,
    { expiresIn: "7d" }
  );
};

// ------------------------------------
// AUTHENTICATION MIDDLEWARE
// ------------------------------------

const authenticateToken = (req, res, next) => {
  const authHeader = req.headers.authorization;
  const token = authHeader && authHeader.split(" ")[1];

  if (!token) {
    return res.status(401).json({
      error: "Please log in first",
    });
  }

  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch (error) {
    return res.status(403).json({
      error: "Invalid or expired token",
    });
  }
};

// ------------------------------------
// HEALTH CHECK
// ------------------------------------

app.get("/api/health", (req, res) => {
  res.json({
    message: "NoteSpace API is running!",
  });
});

// ------------------------------------
// REGISTER
// ------------------------------------

app.post("/api/auth/register", async (req, res) => {
  try {
    const { name, email, password } = req.body;

    if (!name?.trim() || !email?.trim() || !password) {
      return res.status(400).json({
        error: "Name, email and password are required",
      });
    }

    if (password.length < 8) {
      return res.status(400).json({
        error: "Password must be at least 8 characters",
      });
    }

    const normalizedEmail = email.trim().toLowerCase();

    const existing = await pool.query(
      "SELECT id FROM users WHERE email = $1",
      [normalizedEmail]
    );

    if (existing.rows.length > 0) {
      return res.status(409).json({
        error: "An account with this email already exists",
      });
    }

    const hashedPassword = await bcrypt.hash(password, 12);

    const result = await pool.query(
      `INSERT INTO users (name, email, password)
       VALUES ($1, $2, $3)
       RETURNING id, name, email`,
      [name.trim(), normalizedEmail, hashedPassword]
    );

    const user = result.rows[0];

    // Assign old unowned notes to the first registered account.
    await pool.query(
      "UPDATE notes SET user_id = $1 WHERE user_id IS NULL",
      [user.id]
    );

    res.status(201).json({
      message: "Account created successfully",
      token: createToken(user),
      user,
    });
  } catch (error) {
    console.error("Registration error:", error);

    res.status(500).json({
      error: "Registration failed",
    });
  }
});

// ------------------------------------
// LOGIN
// ------------------------------------

app.post("/api/auth/login", async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email?.trim() || !password) {
      return res.status(400).json({
        error: "Email and password are required",
      });
    }

    const result = await pool.query(
      "SELECT * FROM users WHERE email = $1",
      [email.trim().toLowerCase()]
    );

    if (!result.rows.length) {
      return res.status(401).json({
        error: "Incorrect email or password",
      });
    }

    const user = result.rows[0];

    const passwordMatches = await bcrypt.compare(
      password,
      user.password
    );

    if (!passwordMatches) {
      return res.status(401).json({
        error: "Incorrect email or password",
      });
    }

    const safeUser = {
      id: user.id,
      name: user.name,
      email: user.email,
    };

    res.json({
      message: "Login successful",
      token: createToken(safeUser),
      user: safeUser,
    });
  } catch (error) {
    console.error("Login error:", error);

    res.status(500).json({
      error: "Login failed",
    });
  }
});

// ------------------------------------
// CURRENT USER
// ------------------------------------

app.get(
  "/api/auth/me",
  authenticateToken,
  async (req, res) => {
    try {
      const result = await pool.query(
        `SELECT id, name, email
         FROM users
         WHERE id = $1`,
        [req.user.id]
      );

      if (!result.rows.length) {
        return res.status(404).json({
          error: "User not found",
        });
      }

      res.json(result.rows[0]);
    } catch (error) {
      console.error(error);

      res.status(500).json({
        error: "Could not fetch user",
      });
    }
  }
);

// ------------------------------------
// TAG HELPER
// ------------------------------------

async function saveTags(client, noteId, userId, tagNames = []) {
  await client.query(
    "DELETE FROM note_tags WHERE note_id = $1",
    [noteId]
  );

  const uniqueTags = [
    ...new Set(
      (Array.isArray(tagNames) ? tagNames : [])
        .filter((tag) => typeof tag === "string")
        .map((tag) => tag.trim().toLowerCase())
        .filter(Boolean)
    ),
  ];

  for (const tagName of uniqueTags) {
    const tagResult = await client.query(
      `INSERT INTO tags (name, user_id)
       VALUES ($1, $2)
       ON CONFLICT (user_id, name)
       DO UPDATE SET name = EXCLUDED.name
       RETURNING id`,
      [tagName, userId]
    );

    await client.query(
      `INSERT INTO note_tags (note_id, tag_id)
       VALUES ($1, $2)
       ON CONFLICT DO NOTHING`,
      [noteId, tagResult.rows[0].id]
    );
  }
}

// ------------------------------------
// VALIDATE CATEGORY OWNERSHIP
// ------------------------------------

async function categoryBelongsToUser(
  client,
  categoryId,
  userId
) {
  if (!categoryId) return true;

  if (!validId(categoryId)) return false;

  const result = await client.query(
    `SELECT id
     FROM categories
     WHERE id = $1 AND user_id = $2`,
    [categoryId, userId]
  );

  return result.rows.length > 0;
}

// ------------------------------------
// FETCH ONE NOTE
// ------------------------------------

async function getNote(noteId, userId) {
  const result = await pool.query(
    `SELECT
       n.*,
       c.name AS category_name,
       COALESCE(
         json_agg(
           DISTINCT jsonb_build_object(
             'id', t.id,
             'name', t.name
           )
         ) FILTER (WHERE t.id IS NOT NULL),
         '[]'
       ) AS tags
     FROM notes n
     LEFT JOIN categories c ON n.category_id = c.id
     LEFT JOIN note_tags nt ON n.id = nt.note_id
     LEFT JOIN tags t ON nt.tag_id = t.id
     WHERE n.id = $1
  AND n.user_id = $2
  AND n.is_deleted = FALSE
     GROUP BY n.id, c.name`,
    [noteId, userId]
  );

  return result.rows[0];
}

// ------------------------------------
// GET NOTES
// ------------------------------------

app.get(
  "/api/notes",
  authenticateToken,
  async (req, res) => {
    try {
      const archived = req.query.archived === "true";

      const result = await pool.query(
        `SELECT
           n.*,
           c.name AS category_name,
           COALESCE(
             json_agg(
               DISTINCT jsonb_build_object(
                 'id', t.id,
                 'name', t.name
               )
             ) FILTER (WHERE t.id IS NOT NULL),
             '[]'
           ) AS tags
         FROM notes n
         LEFT JOIN categories c ON n.category_id = c.id
         LEFT JOIN note_tags nt ON n.id = nt.note_id
         LEFT JOIN tags t ON nt.tag_id = t.id
         WHERE n.user_id = $1
  AND n.is_archived = $2
  AND n.is_deleted = FALSE
         GROUP BY n.id, c.name
         ORDER BY n.is_pinned DESC, n.created_at DESC`,
        [req.user.id, archived]
      );

      res.json(result.rows);
    } catch (error) {
      console.error("Fetch notes error:", error);

      res.status(500).json({
        error: "Could not fetch notes",
      });
    }
  }
);


// ------------------------------------
// GET TRASH NOTES
// ------------------------------------

app.get(
  "/api/trash",
  authenticateToken,
  async (req, res) => {
    try {
      const result = await pool.query(
        `SELECT
           n.*,
           c.name AS category_name,
           COALESCE(
             json_agg(
               DISTINCT jsonb_build_object(
                 'id', t.id,
                 'name', t.name
               )
             ) FILTER (WHERE t.id IS NOT NULL),
             '[]'
           ) AS tags
         FROM notes n
         LEFT JOIN categories c ON n.category_id = c.id
         LEFT JOIN note_tags nt ON n.id = nt.note_id
         LEFT JOIN tags t ON nt.tag_id = t.id
         WHERE n.user_id = $1
           AND n.is_deleted = TRUE
         GROUP BY n.id, c.name
         ORDER BY n.updated_at DESC`,
        [req.user.id]
      );

      res.json(result.rows);
    } catch (error) {
      console.error("Fetch Trash error:", error);

      res.status(500).json({
        error: "Could not fetch Trash notes",
      });
    }
  }
);


// ------------------------------------
// RESTORE NOTE FROM TRASH
// ------------------------------------


app.patch(
  "/api/trash/:id/restore",
  authenticateToken,
  async (req, res) => {
    try {
      const { id } = req.params;
      console.log("RESTORE DEBUG:", {
  noteId: id,
  authenticatedUser: req.user,
  userId: req.user.id,
});

      if (!validId(id)) {
        return res.status(400).json({
          error: "Invalid note ID",
        });
      }

      const result = await pool.query(
        `UPDATE notes
         SET is_deleted = FALSE,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
           AND user_id = $2
           AND is_deleted = TRUE
         RETURNING id, title, is_deleted`,
        [id, req.user.id]
      );

      if (!result.rows.length) {
        return res.status(404).json({
          error: "Deleted note not found",
        });
      }

      res.json({
        message: "Note restored successfully",
        note: result.rows[0],
      });
    } catch (error) {
      console.error("Restore note error:", error);

      res.status(500).json({
        error: "Could not restore note",
      });
    }
  }
);



// ------------------------------------
// PERMANENTLY DELETE NOTE FROM TRASH
// ------------------------------------

app.delete(
  "/api/trash/:id",
  authenticateToken,
  async (req, res) => {
    try {
      const { id } = req.params;

      if (!validId(id)) {
        return res.status(400).json({
          error: "Invalid note ID",
        });
      }

      const result = await pool.query(
        `DELETE FROM notes
         WHERE id = $1
           AND user_id = $2
           AND is_deleted = TRUE
         RETURNING id`,
        [id, req.user.id]
      );

      if (!result.rows.length) {
        return res.status(404).json({
          error: "Deleted note not found",
        });
      }

      res.json({
        message: "Note permanently deleted",
      });
    } catch (error) {
      console.error("Permanent delete error:", error);

      res.status(500).json({
        error: "Could not permanently delete note",
      });
    }
  }
);


// ------------------------------------
// EMPTY TRASH
// ------------------------------------

app.delete(
  "/api/trash",
  authenticateToken,
  async (req, res) => {
    try {
      const result = await pool.query(
        `DELETE FROM notes
         WHERE user_id = $1
           AND is_deleted = TRUE
         RETURNING id`,
        [req.user.id]
      );

      res.json({
        message: "Trash emptied successfully",
        deletedCount: result.rowCount,
      });
    } catch (error) {
      console.error("Empty Trash error:", error);

      res.status(500).json({
        error: "Could not empty Trash",
      });
    }
  }
);

// ------------------------------------
// CREATE NOTE
// ------------------------------------

app.post(
  "/api/notes",
  authenticateToken,
  async (req, res) => {
    const client = await pool.connect();

    try {
      const {
        title,
        content,
        category_id,
        tags = [],
        reminder_at = null,
      } = req.body;

      if (
        typeof title !== "string" ||
        !title.trim() ||
        typeof content !== "string" ||
        !content.trim()
      ) {
        return res.status(400).json({
          error: "Title and content are required",
        });
      }

      if (!isValidReminder(reminder_at)) {
        return res.status(400).json({
          error: "Invalid reminder date and time",
        });
      }

      await client.query("BEGIN");

      if (
        !(await categoryBelongsToUser(
          client,
          category_id,
          req.user.id
        ))
      ) {
        await client.query("ROLLBACK");

        return res.status(400).json({
          error: "Invalid category",
        });
      }

      const result = await client.query(
        `INSERT INTO notes
         (title, content, category_id, user_id, reminder_at)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id`,
        [
          title.trim(),
          content.trim(),
          category_id || null,
          req.user.id,
          reminder_at || null,
        ]
      );

      const noteId = result.rows[0].id;

      await saveTags(client, noteId, req.user.id, tags);

      await client.query("COMMIT");

      res.status(201).json(
        await getNote(noteId, req.user.id)
      );
    } catch (error) {
      await client.query("ROLLBACK");

      console.error("Create note error:", error);

      res.status(500).json({
        error: "Could not create note",
      });
    } finally {
      client.release();
    }
  }
);

// ------------------------------------
// UPDATE NOTE
// ------------------------------------

app.put(
  "/api/notes/:id",
  authenticateToken,
  async (req, res) => {
    const client = await pool.connect();

    try {
      const { id } = req.params;

      const {
        title,
        content,
        category_id,
        tags = [],
      } = req.body;

      const hasReminder = Object.prototype.hasOwnProperty.call(
        req.body,
        "reminder_at"
      );

      const reminderAt = hasReminder
        ? (req.body.reminder_at || null)
        : null;

      if (!validId(id)) {
        return res.status(400).json({
          error: "Invalid note ID",
        });
      }

      if (
        typeof title !== "string" ||
        !title.trim() ||
        typeof content !== "string" ||
        !content.trim()
      ) {
        return res.status(400).json({
          error: "Title and content are required",
        });
      }

      if (hasReminder && !isValidReminder(reminderAt)) {
        return res.status(400).json({
          error: "Invalid reminder date and time",
        });
      }

      await client.query("BEGIN");

      if (
        !(await categoryBelongsToUser(
          client,
          category_id,
          req.user.id
        ))
      ) {
        await client.query("ROLLBACK");

        return res.status(400).json({
          error: "Invalid category",
        });
      }

      const result = await client.query(
        `UPDATE notes
         SET title = $1,
             content = $2,
             category_id = $3,
             reminder_at = CASE
               WHEN $4 THEN $5
               ELSE reminder_at
             END,
             reminder_sent = CASE
               WHEN $4 AND reminder_at IS DISTINCT FROM $5
               THEN FALSE
               ELSE reminder_sent
             END,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $6
  AND user_id = $7
  AND is_deleted = FALSE
         RETURNING id`,
        [
          title.trim(),
          content.trim(),
          category_id || null,
          hasReminder,
          reminderAt,
          id,
          req.user.id,
        ]
      );

      if (!result.rows.length) {
        await client.query("ROLLBACK");

        return res.status(404).json({
          error: "Note not found",
        });
      }

      await saveTags(client, id, req.user.id, tags);

      await client.query("COMMIT");

      res.json(await getNote(id, req.user.id));
    } catch (error) {
      await client.query("ROLLBACK");

      console.error("Update note error:", error);

      res.status(500).json({
        error: "Could not update note",
      });
    } finally {
      client.release();
    }
  }
);

// ------------------------------------
// GET DUE REMINDERS
// ------------------------------------

app.get(
  "/api/reminders/due",
  authenticateToken,
  async (req, res) => {
    try {
      const result = await pool.query(
        `SELECT id, title, content, reminder_at
         FROM notes
         WHERE user_id = $1
           AND reminder_at <= CURRENT_TIMESTAMP
           AND reminder_sent = FALSE
           AND is_archived = FALSE
           AND is_deleted = FALSE
         ORDER BY reminder_at ASC`,
        [req.user.id]
      );

      res.json(result.rows);
    } catch (error) {
      console.error("Due reminders error:", error);

      res.status(500).json({
        error: "Could not fetch due reminders",
      });
    }
  }
);

// ------------------------------------
// MARK REMINDER AS SENT
// ------------------------------------

app.patch(
  "/api/notes/:id/reminder-sent",
  authenticateToken,
  async (req, res) => {
    try {
      if (!validId(req.params.id)) {
        return res.status(400).json({
          error: "Invalid note ID",
        });
      }

      const result = await pool.query(
        `UPDATE notes
         SET reminder_sent = TRUE
         WHERE id = $1
  AND user_id = $2
  AND is_deleted = FALSE
         RETURNING id, reminder_at, reminder_sent`,
        [req.params.id, req.user.id]
      );

      if (!result.rows.length) {
        return res.status(404).json({
          error: "Note not found",
        });
      }

      res.json({
        message: "Reminder marked as sent",
        note: result.rows[0],
      });
    } catch (error) {
      console.error("Mark reminder error:", error);

      res.status(500).json({
        error: "Could not update reminder status",
      });
    }
  }
);

// ------------------------------------
// DELETE NOTE
// ------------------------------------

// ------------------------------------
// SOFT DELETE NOTE
// ------------------------------------

app.delete(
  "/api/notes/:id",
  authenticateToken,
  async (req, res) => {
    try {
      const { id } = req.params;

      if (!validId(id)) {
        return res.status(400).json({
          error: "Invalid note ID",
        });
      }

      const result = await pool.query(
        `UPDATE notes
         SET is_deleted = TRUE,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
           AND user_id = $2
           AND is_deleted = FALSE
         RETURNING id`,
        [id, req.user.id]
      );

      if (!result.rows.length) {
        return res.status(404).json({
          error: "Note not found",
        });
      }

      res.json({
        message: "Note moved to Trash successfully",
      });
    } catch (error) {
      console.error("Move note to Trash error:", error);

      res.status(500).json({
        error: "Could not move note to Trash",
      });
    }
  }
);

// ------------------------------------
// PIN / UNPIN
// ------------------------------------

app.patch(
  "/api/notes/:id/pin",
  authenticateToken,
  async (req, res) => {
    try {
      const result = await pool.query(
        `UPDATE notes
         SET is_pinned = NOT is_pinned
         WHERE id = $1 AND user_id = $2
         RETURNING *`,
        [req.params.id, req.user.id]
      );

      if (!result.rows.length) {
        return res.status(404).json({
          error: "Note not found",
        });
      }

      res.json(result.rows[0]);
    } catch (error) {
      console.error("Pin error:", error);

      res.status(500).json({
        error: "Could not update pin status",
      });
    }
  }
);

// ------------------------------------
// ARCHIVE / RESTORE
// ------------------------------------

app.patch(
  "/api/notes/:id/archive",
  authenticateToken,
  async (req, res) => {
    try {
      const { is_archived } = req.body;

      if (typeof is_archived !== "boolean") {
        return res.status(400).json({
          error: "is_archived must be true or false",
        });
      }

      const result = await pool.query(
        `UPDATE notes
         SET is_archived = $1,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $2
  AND user_id = $3
  AND is_deleted = FALSE
         RETURNING *`,
        [is_archived, req.params.id, req.user.id]
      );

      if (!result.rows.length) {
        return res.status(404).json({
          error: "Note not found",
        });
      }

      res.json(result.rows[0]);
    } catch (error) {
      console.error("Archive error:", error);

      res.status(500).json({
        error: "Could not update archive status",
      });
    }
  }
);

// ------------------------------------
// FAVORITE / UNFAVORITE
// ------------------------------------

app.patch(
  "/api/notes/:id/favorite",
  authenticateToken,
  async (req, res) => {
    try {
      const { is_favorite } = req.body;

      if (typeof is_favorite !== "boolean") {
        return res.status(400).json({
          error: "is_favorite must be true or false",
        });
      }

      const result = await pool.query(
        `UPDATE notes
         SET is_favorite = $1
         WHERE id = $2
  AND user_id = $3
  AND is_deleted = FALSE
         RETURNING *`,
        [is_favorite, req.params.id, req.user.id]
      );

      if (!result.rows.length) {
        return res.status(404).json({
          error: "Note not found",
        });
      }

      res.json(result.rows[0]);
    } catch (error) {
      console.error("Favorite error:", error);

      res.status(500).json({
        error: "Could not update favorite status",
      });
    }
  }
);

// ------------------------------------
// CATEGORY MANAGEMENT
// ------------------------------------

// GET USER CATEGORIES
app.get(
  "/api/categories",
  authenticateToken,
  async (req, res) => {
    try {
      const result = await pool.query(
        `SELECT id, name, created_at
         FROM categories
         WHERE user_id = $1
         ORDER BY name ASC`,
        [req.user.id]
      );

      res.json(result.rows);
    } catch (error) {
      console.error("Fetch categories error:", error);

      res.status(500).json({
        error: "Could not fetch categories",
      });
    }
  }
);

// CREATE CATEGORY
app.post(
  "/api/categories",
  authenticateToken,
  async (req, res) => {
    try {
      const { name } = req.body;

      if (typeof name !== "string" || !name.trim()) {
        return res.status(400).json({
          error: "Category name is required",
        });
      }

      const categoryName = name.trim();

      if (categoryName.length > 50) {
        return res.status(400).json({
          error: "Category name cannot exceed 50 characters",
        });
      }

      const result = await pool.query(
        `INSERT INTO categories (name, user_id)
         VALUES ($1, $2)
         ON CONFLICT (user_id, name) DO NOTHING
         RETURNING id, name, created_at`,
        [categoryName, req.user.id]
      );

      if (!result.rows.length) {
        return res.status(409).json({
          error: "You already have a category with this name",
        });
      }

      res.status(201).json(result.rows[0]);
    } catch (error) {
      console.error("Create category error:", error);

      res.status(500).json({
        error: "Could not create category",
      });
    }
  }
);

// RENAME CATEGORY
app.put(
  "/api/categories/:id",
  authenticateToken,
  async (req, res) => {
    try {
      const { id } = req.params;
      const { name } = req.body;

      if (!validId(id)) {
        return res.status(400).json({
          error: "Invalid category ID",
        });
      }

      if (typeof name !== "string" || !name.trim()) {
        return res.status(400).json({
          error: "Category name is required",
        });
      }

      const categoryName = name.trim();

      if (categoryName.length > 50) {
        return res.status(400).json({
          error: "Category name cannot exceed 50 characters",
        });
      }

      const result = await pool.query(
        `UPDATE categories
         SET name = $1
         WHERE id = $2 AND user_id = $3
         RETURNING id, name, created_at`,
        [categoryName, id, req.user.id]
      );

      if (!result.rows.length) {
        return res.status(404).json({
          error: "Category not found",
        });
      }

      res.json({
        message: "Category renamed successfully",
        category: result.rows[0],
      });
    } catch (error) {
      if (error.code === "23505") {
        return res.status(409).json({
          error: "You already have a category with this name",
        });
      }

      console.error("Rename category error:", error);

      res.status(500).json({
        error: "Could not rename category",
      });
    }
  }
);

// DELETE CATEGORY
app.delete(
  "/api/categories/:id",
  authenticateToken,
  async (req, res) => {
    const client = await pool.connect();

    try {
      const { id } = req.params;

      if (!validId(id)) {
        return res.status(400).json({
          error: "Invalid category ID",
        });
      }

      await client.query("BEGIN");

      const result = await client.query(
        `SELECT id, name
         FROM categories
         WHERE id = $1 AND user_id = $2
         FOR UPDATE`,
        [id, req.user.id]
      );

      if (!result.rows.length) {
        await client.query("ROLLBACK");

        return res.status(404).json({
          error: "Category not found",
        });
      }

      // Keep notes but remove their category assignment.
      await client.query(
        `UPDATE notes
         SET category_id = NULL
         WHERE category_id = $1 AND user_id = $2`,
        [id, req.user.id]
      );

      await client.query(
        `DELETE FROM categories
         WHERE id = $1 AND user_id = $2`,
        [id, req.user.id]
      );

      await client.query("COMMIT");

      res.json({
        message: "Category deleted successfully",
        category: result.rows[0],
      });
    } catch (error) {
      await client.query("ROLLBACK");

      console.error("Delete category error:", error);

      res.status(500).json({
        error: "Could not delete category",
      });
    } finally {
      client.release();
    }
  }
);

// ------------------------------------
// TAG MANAGEMENT
// ------------------------------------

// GET ONLY THE CURRENT USER'S TAGS
app.get(
  "/api/tags",
  authenticateToken,
  async (req, res) => {
    try {
      const result = await pool.query(
        `SELECT
           t.id,
           t.name,
           t.created_at,
           COUNT(DISTINCT n.id)::int AS note_count
         FROM tags t
         LEFT JOIN note_tags nt ON nt.tag_id = t.id
         LEFT JOIN notes n
           ON n.id = nt.note_id
          AND n.user_id = $1
         WHERE t.user_id = $1
         GROUP BY t.id
         ORDER BY t.name ASC`,
        [req.user.id]
      );

      res.json(result.rows);
    } catch (error) {
      console.error("Fetch tags error:", error);

      res.status(500).json({
        error: "Could not fetch tags",
      });
    }
  }
);

// CREATE TAG
app.post(
  "/api/tags",
  authenticateToken,
  async (req, res) => {
    try {
      const { name } = req.body;

      if (typeof name !== "string" || !name.trim()) {
        return res.status(400).json({
          error: "Tag name is required",
        });
      }

      const tagName = name.trim().toLowerCase();

      if (tagName.length > 50) {
        return res.status(400).json({
          error: "Tag name cannot exceed 50 characters",
        });
      }

      const result = await pool.query(
        `INSERT INTO tags (name, user_id)
         VALUES ($1, $2)
         ON CONFLICT (user_id, name) DO NOTHING
         RETURNING id, name, created_at`,
        [tagName, req.user.id]
      );

      if (!result.rows.length) {
        return res.status(409).json({
          error: "You already have a tag with this name",
        });
      }

      res.status(201).json(result.rows[0]);
    } catch (error) {
      console.error("Create tag error:", error);

      res.status(500).json({
        error: "Could not create tag",
      });
    }
  }
);

// RENAME TAG
app.put(
  "/api/tags/:id",
  authenticateToken,
  async (req, res) => {
    try {
      const { id } = req.params;
      const { name } = req.body;

      if (!validId(id)) {
        return res.status(400).json({
          error: "Invalid tag ID",
        });
      }

      if (typeof name !== "string" || !name.trim()) {
        return res.status(400).json({
          error: "Tag name is required",
        });
      }

      const tagName = name.trim().toLowerCase();

      if (tagName.length > 50) {
        return res.status(400).json({
          error: "Tag name cannot exceed 50 characters",
        });
      }

      const result = await pool.query(
        `UPDATE tags
         SET name = $1
         WHERE id = $2 AND user_id = $3
         RETURNING id, name, created_at`,
        [tagName, id, req.user.id]
      );

      if (!result.rows.length) {
        return res.status(404).json({
          error: "Tag not found",
        });
      }

      res.json({
        message: "Tag renamed successfully",
        tag: result.rows[0],
      });
    } catch (error) {
      if (error.code === "23505") {
        return res.status(409).json({
          error: "You already have a tag with this name",
        });
      }

      console.error("Rename tag error:", error);

      res.status(500).json({
        error: "Could not rename tag",
      });
    }
  }
);

// DELETE TAG
app.delete(
  "/api/tags/:id",
  authenticateToken,
  async (req, res) => {
    const client = await pool.connect();

    try {
      const { id } = req.params;

      if (!validId(id)) {
        return res.status(400).json({
          error: "Invalid tag ID",
        });
      }

      await client.query("BEGIN");

      const tagResult = await client.query(
        `SELECT id, name
         FROM tags
         WHERE id = $1 AND user_id = $2
         FOR UPDATE`,
        [id, req.user.id]
      );

      if (!tagResult.rows.length) {
        await client.query("ROLLBACK");

        return res.status(404).json({
          error: "Tag not found",
        });
      }

      // Remove the tag connections, not the notes.
      await client.query(
        `DELETE FROM note_tags
         WHERE tag_id = $1`,
        [id]
      );

      await client.query(
        `DELETE FROM tags
         WHERE id = $1 AND user_id = $2`,
        [id, req.user.id]
      );

      await client.query("COMMIT");

      res.json({
        message: "Tag deleted successfully",
        tag: tagResult.rows[0],
      });
    } catch (error) {
      await client.query("ROLLBACK");

      console.error("Delete tag error:", error);

      res.status(500).json({
        error: "Could not delete tag",
      });
    } finally {
      client.release();
    }
  }
);

// ------------------------------------
// UPDATE USER PROFILE
// ------------------------------------

app.put(
  "/api/auth/profile",
  authenticateToken,
  async (req, res) => {
    try {
      const { name, email } = req.body;

      if (!name?.trim() || !email?.trim()) {
        return res.status(400).json({
          error: "Name and email are required",
        });
      }

      const normalizedEmail = email.trim().toLowerCase();

      const existing = await pool.query(
        `SELECT id
         FROM users
         WHERE email = $1 AND id != $2`,
        [normalizedEmail, req.user.id]
      );

      if (existing.rows.length > 0) {
        return res.status(409).json({
          error: "This email is already being used by another account",
        });
      }

      const result = await pool.query(
        `UPDATE users
         SET name = $1, email = $2
         WHERE id = $3
         RETURNING id, name, email`,
        [name.trim(), normalizedEmail, req.user.id]
      );

      if (!result.rows.length) {
        return res.status(404).json({
          error: "User not found",
        });
      }

      res.json({
        message: "Profile updated successfully",
        user: result.rows[0],
      });
    } catch (error) {
      console.error("Profile update error:", error);

      res.status(500).json({
        error: "Could not update profile",
      });
    }
  }
);

// ------------------------------------
// CHANGE PASSWORD
// ------------------------------------

app.put(
  "/api/auth/password",
  authenticateToken,
  async (req, res) => {
    try {
      const { currentPassword, newPassword } = req.body;

      if (!currentPassword || !newPassword) {
        return res.status(400).json({
          error: "Current and new passwords are required",
        });
      }

      if (newPassword.length < 8) {
        return res.status(400).json({
          error: "New password must be at least 8 characters",
        });
      }

      const result = await pool.query(
        "SELECT password FROM users WHERE id = $1",
        [req.user.id]
      );

      if (!result.rows.length) {
        return res.status(404).json({
          error: "User not found",
        });
      }

      const passwordMatches = await bcrypt.compare(
        currentPassword,
        result.rows[0].password
      );

      if (!passwordMatches) {
        return res.status(401).json({
          error: "Current password is incorrect",
        });
      }

      const hashedPassword = await bcrypt.hash(
        newPassword,
        12
      );

      await pool.query(
        "UPDATE users SET password = $1 WHERE id = $2",
        [hashedPassword, req.user.id]
      );

      res.json({
        message: "Password changed successfully",
      });
    } catch (error) {
      console.error("Password change error:", error);

      res.status(500).json({
        error: "Could not change password",
      });
    }
  }
);

// ------------------------------------
// START SERVER
// ------------------------------------

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log(`NoteSpace server running on http://localhost:${PORT}`);
});
