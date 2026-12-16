// Package memorystore provides a non-durable store for examples and tests only.
// Production applications must supply a durable, transaction-safe ReceiptStore.
package memorystore

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"sync"
	"time"

	"github.com/RCooLeR/consent"
)

type Store struct {
	mu       sync.Mutex
	active   map[string]consent.Policy
	policies map[string]consent.Policy
	receipts map[string]consent.Receipt
}

func New() *Store {
	return &Store{active: map[string]consent.Policy{}, policies: map[string]consent.Policy{}, receipts: map[string]consent.Receipt{}}
}

// ActivatePolicy publishes a policy for this example store. Reusing an immutable
// policy version for different content is rejected, as is rollback in one epoch.
func (s *Store) ActivatePolicy(p consent.Policy) error {
	if err := p.Validate(); err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if old, ok := s.active[p.Site]; ok && old.Epoch == p.Epoch {
		if p.Version < old.Version {
			return consent.ErrStalePolicy
		}
		if p.Version == old.Version && !same(old, p) {
			return consent.ErrConflict
		}
	}
	if old, ok := s.policies[policyKey(p)]; ok && !same(old, p) {
		return consent.ErrConflict
	}
	s.active[p.Site] = clone(p)
	return nil
}

func (s *Store) Record(ctx context.Context, p consent.Policy, submission consent.Submission, now time.Time) (consent.Receipt, error) {
	if err := ctx.Err(); err != nil {
		return consent.Receipt{}, err
	}
	if err := p.Validate(); err != nil {
		return consent.Receipt{}, err
	}
	if err := submission.Validate(p, now); err != nil {
		return consent.Receipt{}, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	active, ok := s.active[p.Site]
	if !ok || !same(active, p) {
		return consent.Receipt{}, consent.ErrStalePolicy
	}
	if err := consent.ValidateRequestPrivacy(ctx, active, submission); err != nil {
		return consent.Receipt{}, err
	}
	key := submission.Site + "\x00" + submission.Epoch + "\x00" + submission.EventID
	if previous, ok := s.receipts[key]; ok {
		if !sameSubmission(previous.Submission, submission) {
			return consent.Receipt{}, consent.ErrConflict
		}
		return clone(previous), nil
	}
	var random [16]byte
	if _, err := rand.Read(random[:]); err != nil {
		return consent.Receipt{}, err
	}
	if now.IsZero() {
		return consent.Receipt{}, errors.New("server timestamp is required")
	}
	receipt := consent.Receipt{ID: hex.EncodeToString(random[:]), Submission: submission, Policy: clone(p), ReceivedAt: now.UTC(), ExpiresAt: p.ChoiceExpiry(submission.DecidedAt)}
	s.policies[policyKey(p)] = clone(p)
	s.receipts[key] = clone(receipt)
	return clone(receipt), nil
}

// Purge removes expired retention records and then unreferenced snapshots. It
// does not change the active configuration. Hosts schedule equivalent durable
// deletion and manage backup retention separately.
func (s *Store) Purge(now time.Time) (receipts, policies int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for key, r := range s.receipts {
		// Anonymous submissions cannot revoke another visitor's proof by naming a receipt ID.
		// Keep evidence for until-change policies until the host retires that policy.
		if r.Policy.RememberUntilChange && policyKey(s.active[r.Policy.Site]) == policyKey(r.Policy) {
			continue
		}
		if !r.ReceivedAt.Add(time.Duration(r.Policy.RetentionDays) * 24 * time.Hour).After(now) {
			delete(s.receipts, key)
			receipts++
		}
	}
	referenced := map[string]bool{}
	for _, r := range s.receipts {
		referenced[policyKey(r.Policy)] = true
	}
	for key := range s.policies {
		if !referenced[key] {
			delete(s.policies, key)
			policies++
		}
	}
	return
}

func (s *Store) Counts() (receipts, policies int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return len(s.receipts), len(s.policies)
}

func policyKey(p consent.Policy) string {
	b, _ := json.Marshal([]any{p.Site, p.Epoch, p.Version})
	return string(b)
}
func same(a, b any) bool { x, _ := json.Marshal(a); y, _ := json.Marshal(b); return bytes.Equal(x, y) }
func sameSubmission(a, b consent.Submission) bool {
	a.DecidedAt = a.DecidedAt.UTC()
	b.DecidedAt = b.DecidedAt.UTC()
	return same(a, b)
}
func clone[T any](v T) T { b, _ := json.Marshal(v); var out T; _ = json.Unmarshal(b, &out); return out }
