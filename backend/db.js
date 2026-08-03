const fs = require('fs');
const path = require('path');

const dbPath = path.join(__dirname, 'data.json');

// Super simple JSON-based mock for better-sqlite3 API
class MockDB {
  constructor() {
    this.data = { tasks: [] };
    this.load();
  }

  load() {
    if (fs.existsSync(dbPath)) {
      try {
        this.data = JSON.parse(fs.readFileSync(dbPath, 'utf8'));
      } catch (e) {
        this.data = { tasks: [] };
      }
    }
  }

  save() {
    fs.writeFileSync(dbPath, JSON.stringify(this.data, null, 2));
  }

  pragma() {}
  exec() {}

  prepare(query) {
    return {
      run: (...args) => {
        if (query.includes('INSERT INTO tasks')) {
          this.data.tasks.push({
            id: args[0],
            workspaceId: args[1],
            title: args[2],
            description: args[3],
            criteria: args[4],
            created_at: new Date().toISOString()
          });
          this.save();
        }
      },
      get: (workspaceId) => {
        if (query.includes('SELECT * FROM tasks WHERE workspaceId')) {
          const workspaceTasks = this.data.tasks.filter(t => t.workspaceId === workspaceId);
          if (workspaceTasks.length === 0) return null;
          // Return the latest one
          return workspaceTasks.sort((a, b) => new Date(b.created_at) - new Date(a.created_at))[0];
        }
        return null;
      }
    };
  }
}

module.exports = new MockDB();
