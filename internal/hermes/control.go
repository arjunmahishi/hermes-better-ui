// Package hermes talks to a local Hermes gateway's control socket ($HERMES_HOME/gateway.sock),
// the same way native Hermes Desktop does: identify the running gateway, then mint one-use tickets.
package hermes

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"path/filepath"
	"time"
)

// Endpoint is the running gateway as its control socket describes it.
type Endpoint struct {
	APIOrigin  string // e.g. http://127.0.0.1:9120
	InstanceID string
	ProfileID  string
}

// Ticket purposes the gateway accepts.
const (
	PurposeHTTP        = "native-http" // REST: X-Hermes-Gateway-Ticket header
	PurposeInteractive = "interactive" // /api/ws: hermes-gateway-ticket.<t> subprotocol
)

// Control is a client for one Hermes home's control socket.
type Control struct {
	Home string // HERMES_HOME, e.g. ~/.hermes
}

func (c Control) call(ctx context.Context, verb string, params, out any) error {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	var d net.Dialer
	conn, err := d.DialContext(ctx, "unix", filepath.Join(c.Home, "gateway.sock"))
	if err != nil {
		return fmt.Errorf("hermes control socket: %w", err)
	}
	defer conn.Close()
	if dl, ok := ctx.Deadline(); ok {
		conn.SetDeadline(dl)
	}
	req := map[string]any{"protocol": 1, "id": 1, "verb": verb}
	if params != nil {
		req["params"] = params
	}
	b, err := json.Marshal(req)
	if err != nil {
		return err
	}
	if _, err := conn.Write(append(b, '\n')); err != nil {
		return fmt.Errorf("hermes control %s: %w", verb, err)
	}
	line, err := bufio.NewReader(conn).ReadBytes('\n')
	if err != nil {
		return fmt.Errorf("hermes control %s: %w", verb, err)
	}
	var resp struct {
		OK     bool            `json:"ok"`
		Result json.RawMessage `json:"result"`
		Error  json.RawMessage `json:"error"`
	}
	if err := json.Unmarshal(line, &resp); err != nil {
		return fmt.Errorf("hermes control %s: %w", verb, err)
	}
	if !resp.OK {
		return fmt.Errorf("hermes control %s refused: %s", verb, resp.Error)
	}
	return json.Unmarshal(resp.Result, out)
}

// Identify returns the gateway serving this home.
func (c Control) Identify(ctx context.Context) (Endpoint, error) {
	var r struct {
		State          string `json:"state"`
		APIOrigin      string `json:"api_origin"`
		InstanceID     string `json:"instance_id"`
		ServedProfiles []struct {
			ProfileID string `json:"profile_id"`
			Home      string `json:"home"`
		} `json:"served_profiles"`
	}
	if err := c.call(ctx, "identify", nil, &r); err != nil {
		return Endpoint{}, err
	}
	if r.State != "ready" {
		return Endpoint{}, fmt.Errorf("hermes gateway is %q, not ready", r.State)
	}
	if r.APIOrigin == "" || r.InstanceID == "" {
		return Endpoint{}, errors.New("hermes gateway did not report an api origin and instance id")
	}
	home, _ := filepath.Abs(c.Home)
	for _, p := range r.ServedProfiles {
		if filepath.Clean(p.Home) == home {
			return Endpoint{APIOrigin: r.APIOrigin, InstanceID: r.InstanceID, ProfileID: p.ProfileID}, nil
		}
	}
	return Endpoint{}, fmt.Errorf("hermes gateway does not serve %s", home)
}

// Ticket identifies the gateway and mints a one-use ticket for purpose. The gateway's
// instance can change between calls (restart), so identify runs every time.
func (c Control) Ticket(ctx context.Context, purpose string) (string, Endpoint, error) {
	ep, err := c.Identify(ctx)
	if err != nil {
		return "", Endpoint{}, err
	}
	params := map[string]any{"profile_id": ep.ProfileID, "instance_id": ep.InstanceID, "purpose": purpose}
	if purpose == PurposeInteractive {
		params["scope"] = "host"
	}
	var r struct {
		Ticket string `json:"ticket"`
	}
	if err := c.call(ctx, "session-ticket", params, &r); err != nil {
		return "", Endpoint{}, err
	}
	if r.Ticket == "" {
		return "", Endpoint{}, errors.New("hermes returned an empty ticket")
	}
	return r.Ticket, ep, nil
}
