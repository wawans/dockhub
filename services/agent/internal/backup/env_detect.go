package backup

import (
	"context"
	"encoding/json"
	"os/exec"
	"strings"
)

// DetectedDBEnv holds in-memory database credentials discovered from a container's Config.Env.
type DetectedDBEnv struct {
	Username string
	Password string
	Database string
	Secrets  []string
}

// DetectContainerDBEnv inspects a container's environment variables in memory (never written to disk).
func DetectContainerDBEnv(ctx context.Context, engine, containerID string) DetectedDBEnv {
	cid := strings.TrimSpace(containerID)
	if cid == "" || strings.HasPrefix(cid, "-") {
		return DetectedDBEnv{}
	}
	out, err := exec.CommandContext(ctx, "docker", "inspect", "--format", "{{json .Config.Env}}", cid).Output()
	if err != nil {
		return DetectedDBEnv{}
	}
	var rawEnv []string
	if err := json.Unmarshal(out, &rawEnv); err != nil {
		return DetectedDBEnv{}
	}
	return ParseContainerDBEnv(engine, rawEnv)
}

// ParseContainerDBEnv extracts engine-specific username, password, database, and scrubbable secrets.
func ParseContainerDBEnv(engine string, rawEnv []string) DetectedDBEnv {
	env := make(map[string]string, len(rawEnv))
	for _, entry := range rawEnv {
		k, v, ok := strings.Cut(entry, "=")
		if !ok {
			continue
		}
		env[strings.TrimSpace(k)] = v
	}

	var res DetectedDBEnv
	addSecret := func(s string) {
		if strings.TrimSpace(s) != "" {
			res.Secrets = append(res.Secrets, s)
		}
	}

	switch strings.ToLower(strings.TrimSpace(engine)) {
	case "pg_dump", "postgres":
		res.Username = firstNonEmpty(env["POSTGRES_USER"], env["PGUSER"])
		res.Password = firstNonEmpty(env["POSTGRES_PASSWORD"], env["PGPASSWORD"])
		res.Database = firstNonEmpty(env["POSTGRES_DB"], env["PGDATABASE"])
		addSecret(res.Password)
	case "mysqldump", "mysql", "mariadb":
		if pw := firstNonEmpty(env["MYSQL_ROOT_PASSWORD"], env["MARIADB_ROOT_PASSWORD"]); pw != "" {
			res.Username = "root"
			res.Password = pw
		} else if user := firstNonEmpty(env["MYSQL_USER"], env["MARIADB_USER"]); user != "" {
			res.Username = user
			res.Password = firstNonEmpty(env["MYSQL_PASSWORD"], env["MARIADB_PASSWORD"])
		}
		res.Database = firstNonEmpty(env["MYSQL_DATABASE"], env["MARIADB_DATABASE"])
		addSecret(res.Password)
	case "mongodump", "mongodb":
		res.Username = firstNonEmpty(env["MONGO_INITDB_ROOT_USERNAME"], env["MONGODB_ROOT_USER"])
		res.Password = firstNonEmpty(env["MONGO_INITDB_ROOT_PASSWORD"], env["MONGODB_ROOT_PASSWORD"])
		res.Database = firstNonEmpty(env["MONGO_INITDB_DATABASE"])
		addSecret(res.Password)
	case "redis_rdb", "redis":
		res.Password = firstNonEmpty(env["REDIS_PASSWORD"], env["REDISCLI_AUTH"])
		addSecret(res.Password)
	}

	return res
}

func firstNonEmpty(vals ...string) string {
	for _, v := range vals {
		if t := strings.TrimSpace(v); t != "" {
			return t
		}
	}
	return ""
}
