const fs = require('fs');
const path = require('path');

const dbPath = path.join(__dirname, 'data.json');

const initialData = () => ({
  tasks: [],
  taskSessions: [],
  launchTokens: []
});

class MockDB {
  constructor() {
    this.data = initialData();
    this.load();
  }

  load() {
    if (!fs.existsSync(dbPath)) {
      this.data = initialData();
      return;
    }

    try {
      const parsed = JSON.parse(fs.readFileSync(dbPath, 'utf8'));
      this.data = {
        tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [],
        taskSessions: Array.isArray(parsed.taskSessions) ? parsed.taskSessions : [],
        launchTokens: Array.isArray(parsed.launchTokens) ? parsed.launchTokens : [],
      };
    } catch (e) {
      this.data = initialData();
    }
  }

  save() {
    fs.writeFileSync(dbPath, JSON.stringify(this.data, null, 2));
  }

  pragma() {}
  exec() {}

  prepare(query) {
    const normalized = query.replace(/\s+/g, ' ').trim();

    return {
      run: (...args) => {
        if (normalized.includes('INSERT INTO tasks')) {
          this.data.tasks.push({
            id: args[0],
            workspaceId: args[1],
            sessionId: args[2],
            userId: args[3],
            title: args[4],
            description: args[5],
            criteria: args[6],
            status: args[7],
            specification: args[8] || null,
            source: args[9] || 'codeplay',
            externalUserId: args[10] || null,
            lessonId: args[11] || null,
            courseId: args[12] || null,
            caveats: args[13] || [],
            studentInstructions: args[14] || '',

            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            completed_at: null,
          });
          this.save();
          return;
        }

        if (normalized.includes('INSERT INTO task_sessions')) {
          const existing = this.data.taskSessions.find(session => session.sessionId === args[0]);
          const payload = {
            sessionId: args[0],
            taskId: args[1],
            userId: args[2],
            workspaceId: args[3],
            status: args[4],
            source: args[5] || 'codeplay',
            lessonId: args[6] || null,
            courseId: args[7] || null,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            completed_at: null,
          };

          if (existing) {
            Object.assign(existing, payload, { created_at: existing.created_at });
          } else {
            this.data.taskSessions.push(payload);
          }

          this.save();
          return;
        }

        if (normalized.includes('INSERT INTO launch_tokens')) {
          this.data.launchTokens.push({
            token: args[0],
            taskId: args[1],
            userId: args[2],
            workspaceId: args[3],
            parentSessionId: args[4],
            createdAt: args[5],
            expiresAt: args[6],
            status: args[7] || 'active',
          });
          this.save();
          return;
        }

        if (normalized.startsWith('UPDATE launch_tokens SET status = ? WHERE token = ?')) {
          const [status, token] = args;
          const found = this.data.launchTokens.find(t => t.token === token);
          if (found) {
            found.status = status;
            this.save();
          }
          return;
        }

        if (normalized.startsWith('UPDATE tasks SET status = ?')) {
          const [status, taskId] = args;
          const task = this.data.tasks.find(item => item.id === taskId);
          if (task) {
            task.status = status;
            task.updated_at = new Date().toISOString();
            if (status === 'completed') {
              task.completed_at = new Date().toISOString();
            }
            this.save();
          }
          return;
        }

        if (normalized.startsWith('UPDATE task_sessions SET status = ?')) {
          const [status, sessionId] = args;
          const session = this.data.taskSessions.find(item => item.sessionId === sessionId);
          if (session) {
            session.status = status;
            session.updated_at = new Date().toISOString();
            if (status === 'completed') {
              session.completed_at = new Date().toISOString();
            }
            this.save();
          }
        }
      },
      get: (...args) => {
        if (normalized.includes('SELECT * FROM launch_tokens WHERE token = ?')) {
          const token = args[0];
          return this.data.launchTokens.find(t => t.token === token) || null;
        }

        if (normalized.includes('SELECT * FROM tasks WHERE workspaceId = ? ORDER BY created_at DESC LIMIT 1')) {
          const workspaceId = args[0];
          const workspaceTasks = this.data.tasks.filter(task => task.workspaceId === workspaceId);
          if (workspaceTasks.length === 0) return null;
          return workspaceTasks.sort((a, b) => new Date(b.created_at) - new Date(a.created_at))[0];
        }

        if (normalized.includes('SELECT * FROM tasks WHERE id = ?')) {
          const taskId = args[0];
          return this.data.tasks.find(task => task.id === taskId) || null;
        }

        if (normalized.includes('SELECT * FROM task_sessions WHERE sessionId = ?')) {
          const sessionId = args[0];
          return this.data.taskSessions.find(session => session.sessionId === sessionId) || null;
        }

        if (normalized.includes('SELECT * FROM task_sessions WHERE workspaceId = ?')) {
          const workspaceId = args[0];
          const sessions = this.data.taskSessions.filter(session => session.workspaceId === workspaceId);
          if (sessions.length === 0) return null;
          return sessions.sort((a, b) => new Date(b.created_at) - new Date(a.created_at))[0];
        }

        return null;
      },
      all: () => {
        if (normalized.includes('SELECT * FROM launch_tokens')) {
          return [...this.data.launchTokens];
        }
        if (normalized.includes('SELECT * FROM tasks ORDER BY')) {
          return [...this.data.tasks].sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
        }

        if (normalized.includes('SELECT * FROM task_sessions ORDER BY')) {
          return [...this.data.taskSessions].sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
        }

        return [];
      }
    };
  }
}

module.exports = new MockDB();
