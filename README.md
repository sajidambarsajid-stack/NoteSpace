# NoteSpace – Full-Stack Note-Taking Application

NoteSpace is a full-stack note-taking application designed to help users organize, manage, and access their notes efficiently. It provides a clean interface with rich-text editing, categories, reminders, and user authentication.

## Features

- User registration and login
- Secure password hashing and JWT authentication
- Create, edit, search, and delete notes
- Organize notes using categories and tags
- Pin and favorite important notes
- Archive and restore notes
- Trash management
- Rich-text editing with formatting options
- Set reminders for notes
- Calendar with reminder management
- Dashboard with upcoming reminders
- Light and dark themes
- Responsive design for desktop, tablet, and mobile

## Technologies Used

### Frontend
- React
- Vite
- JavaScript
- CSS
- TipTap Rich Text Editor
- DOMPurify

### Backend
- Node.js
- Express.js
- PostgreSQL
- JSON Web Tokens (JWT)
- bcryptjs
- node-postgres (pg)
- dotenv
- CORS

## Project Structure

```text
NoteSpace/
│
├── client/
│   ├── public/
│   ├── src/
│   ├── package.json
│   └── vite.config.js
│
├── server/
│   ├── server.js
│   ├── package.json
│   └── .env
│
└── .gitignore
```

## Installation and Setup

### Prerequisites

- Node.js and npm
- PostgreSQL
- Git

### 1. Clone the repository

```bash
git clone https://github.com/sajidambarsajid-stack/NoteSpace.git
```

```bash
cd NoteSpace
```

### 2. Set up the backend

```bash
cd server
npm install
```

Create a `.env` file inside the server folder and configure the required database credentials and application secrets.

### 3. Start the backend

```bash
node server.js
```

### 4. Set up the frontend

Open another terminal:

```bash
cd client
npm install
```

### 5. Start the frontend

```bash
npm run dev
```

Open the local URL displayed by Vite in your browser.

## Database

NoteSpace uses PostgreSQL to store application data.

Make sure PostgreSQL is running and the database is configured correctly before starting the backend.

## Security

- Passwords are hashed using bcryptjs.
- Authentication uses JSON Web Tokens.
- Environment variables are stored in `.env`.
- Sensitive environment files are excluded from Git.

**Never upload your `.env` file or expose database credentials and JWT secrets.**

## Application Screenshots

### Login Page
![Login](NoteSpace/login-page.png)

### Dashboard
![Dashboard](NoteSpace/dashboard-1.png)

![Dashboard](NoteSpace/dashboard-2.png)

### Notes Page
![Notes](NoteSpace/notes-page.png)

### Create Note
![Create Note](NoteSpace/create-note.png)

### Calendar
![Calendar](NoteSpace/calendar.png)

## Future Improvements

- Browser push notifications when the application is closed
- Additional productivity features
- Further UI/UX enhancements

## Author

**Sajid**

GitHub: [@sajidambarsajid-stack](https://github.com/sajidambarsajid-stack)

---

*NoteSpace – Organize your thoughts, one note at a time.*
