package memorystore

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	"github.com/RCooLeR/consent"
)

func testPolicy() consent.Policy {
	return consent.Policy{SchemaVersion: 1, Site: "example", Epoch: "epoch-1", Version: 1, ExpiresAfterDays: 1, RetentionDays: 1, Notices: map[string]consent.Notice{"en": {Title: "Privacy", Description: "Choose services.", PrivacyURL: "/privacy"}}, Services: []consent.Service{}}
}
func testSubmission(p consent.Policy, now time.Time) consent.Submission {
	return consent.Submission{EventID: "event-1", Site: p.Site, Epoch: p.Epoch, PolicyVersion: p.Version, Locale: "en", Choices: consent.Choices{Analytics: true}, DecidedAt: now, Sequence: 1}
}

func TestConcurrentIdempotencyAndIsolation(t *testing.T) {
	store := New()
	p := testPolicy()
	if err := store.ActivatePolicy(p); err != nil {
		t.Fatal(err)
	}
	now := time.Now().UTC()
	submission := testSubmission(p, now)
	var wg sync.WaitGroup
	ids := make(chan string, 12)
	errs := make(chan error, 12)
	for range 12 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			r, err := store.Record(context.Background(), p, submission, now)
			if err != nil {
				errs <- err
				return
			}
			ids <- r.ID
		}()
	}
	wg.Wait()
	close(ids)
	close(errs)
	for err := range errs {
		t.Fatal(err)
	}
	id := ""
	for next := range ids {
		if id != "" && id != next {
			t.Fatal("retry created a second receipt")
		}
		id = next
	}
	changed := submission
	changed.Choices.Analytics = false
	if _, err := store.Record(context.Background(), p, changed, now); !errors.Is(err, consent.ErrConflict) {
		t.Fatalf("got %v", err)
	}
	p.Site = "other"
	if err := store.ActivatePolicy(p); err != nil {
		t.Fatal(err)
	}
	submission.Site = p.Site
	if _, err := store.Record(context.Background(), p, submission, now); err != nil {
		t.Fatal(err)
	}
	if receipts, _ := store.Counts(); receipts != 2 {
		t.Fatalf("got %d receipts", receipts)
	}
}

func TestUntilChangeEvidenceSurvivesWhilePolicyActive(t *testing.T) {
	store := New()
	p := testPolicy()
	p.RememberUntilChange = true
	if err := store.ActivatePolicy(p); err != nil {
		t.Fatal(err)
	}
	now := time.Now().UTC()
	receipt, err := store.Record(context.Background(), p, testSubmission(p, now), now)
	if err != nil || receipt.ExpiresAt.Year() != 9999 {
		t.Fatal(receipt.ExpiresAt, err)
	}
	later := now.AddDate(2, 0, 0)
	if n, _ := store.Purge(later); n != 0 {
		t.Fatal("purged active consent evidence")
	}
	p.Version++
	if err := store.ActivatePolicy(p); err != nil {
		t.Fatal(err)
	}
	if n, _ := store.Purge(later); n != 1 {
		t.Fatal("did not retire expired evidence")
	}
}

func TestAtomicPolicyCheckSnapshotAndRetention(t *testing.T) {
	store := New()
	p := testPolicy()
	if err := store.ActivatePolicy(p); err != nil {
		t.Fatal(err)
	}
	now := time.Now().UTC()
	s := testSubmission(p, now)
	r, err := store.Record(context.Background(), p, s, now)
	if err != nil {
		t.Fatal(err)
	}
	r.Policy.Notices["en"] = consent.Notice{Title: "mutated"}
	again, err := store.Record(context.Background(), p, s, now)
	if err != nil || again.Policy.Notices["en"].Title != "Privacy" {
		t.Fatal("caller mutated immutable snapshot")
	}
	changed := testPolicy()
	changed.Notices["en"] = consent.Notice{Title: "Other", Description: "Changed", PrivacyURL: "/privacy"}
	if err := store.ActivatePolicy(changed); !errors.Is(err, consent.ErrConflict) {
		t.Fatalf("same version changed: %v", err)
	}
	changed.Version = 2
	if err := store.ActivatePolicy(changed); err != nil {
		t.Fatal(err)
	}
	if _, err := store.Record(context.Background(), p, s, now); !errors.Is(err, consent.ErrStalePolicy) {
		t.Fatalf("stale decision accepted: %v", err)
	}
	if receipts, policies := store.Purge(now.Add(24 * time.Hour)); receipts != 1 || policies != 1 {
		t.Fatalf("purged %d receipts and %d policies", receipts, policies)
	}
	s = testSubmission(changed, now.Add(24*time.Hour))
	if _, err := store.Record(context.Background(), changed, s, now.Add(24*time.Hour)); err != nil {
		t.Fatal("purge removed active configuration", err)
	}
}

func TestRegionAndGPCRecheckedBeforeIdempotentAcknowledgement(t *testing.T) {
	store := New()
	p := testPolicy()
	p.Regional = &consent.RegionalPolicy{RulesVersion: consent.RegionalRulesVersion, ApplicableProfiles: []string{}}
	if err := store.ActivatePolicy(p); err != nil {
		t.Fatal(err)
	}
	location := consent.Location{Country: "US", Subdivision: "US-CA", Source: "host"}
	region, err := consent.ResolveRegion(p, location)
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now().UTC()
	s := testSubmission(p, now)
	s.Region = &region
	s.PrivacySignals = &consent.PrivacySignals{}
	s.Restrictions = &consent.Processing{}
	ctx := consent.WithRequestPrivacy(context.Background(), location, false)
	if _, err := store.Record(ctx, p, s, now); err != nil {
		t.Fatal(err)
	}
	changedLocation := consent.WithRequestPrivacy(context.Background(), consent.Location{Country: "CA", Subdivision: "CA-QC", Source: "host"}, false)
	if _, err := store.Record(changedLocation, p, s, now); !errors.Is(err, consent.ErrStaleRegion) {
		t.Fatalf("changed region reused old acknowledgement: %v", err)
	}
	headerGPC := consent.WithRequestPrivacy(context.Background(), location, true)
	if _, err := store.Record(headerGPC, p, s, now); !errors.Is(err, consent.ErrPrivacySignals) {
		t.Fatalf("new GPC reused old acknowledgement: %v", err)
	}
	if receipts, _ := store.Counts(); receipts != 1 {
		t.Fatalf("rejected metadata changed receipt count: %d", receipts)
	}
}
