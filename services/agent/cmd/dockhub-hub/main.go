// Command dockhub-hub runs the Control Plane gRPC & WebSocket hub.
package main

import (
	"context"
	"flag"
	"fmt"
	"log/slog"
	"os"
	"os/signal"
	"strings"
	"syscall"

	"github.com/wawans/dockhub/services/agent/internal/hub"
	"github.com/wawans/dockhub/services/agent/internal/version"
)

func main() {
	if err := run(); err != nil {
		os.Exit(1)
	}
}

func run() error {
	var (
		grpcListen     = flag.String("grpc-listen", envOr("HUB_GRPC_ADDR", "127.0.0.1:9443"), "Private mesh gRPC bind address")
		httpListen     = flag.String("http-listen", envOr("HUB_HTTP_ADDR", "127.0.0.1:9444"), "Internal Control Plane HTTP/WS bridge address")
		tlsCert        = flag.String("tls-cert", envOr("HUB_TLS_CERT", ""), "Path to Hub TLS 1.3 server certificate")
		tlsKey         = flag.String("tls-key", envOr("HUB_TLS_KEY", ""), "Path to Hub TLS 1.3 server private key")
		clientCA       = flag.String("client-ca", envOr("HUB_CLIENT_CA", ""), "Path to Internal CA for mTLS agent verification")
		apiURL         = flag.String("api-url", envOr("DOCKHUB_API_URL", ""), "Internal Laravel Control Plane base URL")
		internalSecret = flag.String("internal-secret", envOr("DOCKHUB_HUB_INTERNAL_SECRET", ""), "Shared secret between Laravel API and dockhub-hub (required)")
		allowedOrigins = flag.String("allowed-origins", envOr("DOCKHUB_ALLOWED_ORIGINS", ""), "Comma-separated allowed WebSocket Origin headers")
		showVersion    = flag.Bool("version", false, "Print version and exit")
	)
	flag.Parse()

	if *showVersion {
		fmt.Println(version.String("dockhub-hub"))
		return nil
	}

	logger := slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelInfo}))
	if strings.TrimSpace(*internalSecret) == "" {
		err := fmt.Errorf("DOCKHUB_HUB_INTERNAL_SECRET (--internal-secret) is required")
		logger.Error("dockhub-hub refused to start without internal secret", "error", err)
		return err
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	var bridge *hub.LaravelBridge
	if strings.TrimSpace(*apiURL) != "" {
		bridge = hub.NewLaravelBridge(*apiURL, *internalSecret)
	}

	var origins []string
	for _, o := range strings.Split(*allowedOrigins, ",") {
		if t := strings.TrimSpace(o); t != "" {
			origins = append(origins, t)
		}
	}

	srv := hub.New(hub.Config{
		GRPCListenAddr: *grpcListen,
		HTTPListenAddr: *httpListen,
		TLSCertFile:    *tlsCert,
		TLSKeyFile:     *tlsKey,
		ClientCAFile:   *clientCA,
		InternalSecret: *internalSecret,
		LaravelBridge:  bridge,
		AllowedOrigins: origins,
	}, logger)

	if err := srv.Run(ctx); err != nil {
		logger.Error("dockhub-hub exited with error", "error", err)
		return err
	}
	return nil
}

func envOr(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}
