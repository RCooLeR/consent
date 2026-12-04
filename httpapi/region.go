package httpapi

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"net/netip"
	"regexp"
	"slices"
	"strings"

	"github.com/RCooLeR/consent"
)

type TrustedProxyOptions struct {
	Prefixes          []netip.Prefix
	CountryHeader     string
	SubdivisionHeader string
	ResolutionVersion string
}

// TrustedProxyRegionResolver trusts only the actual immediate peer, never
// X-Forwarded-For. The operator must configure that proxy to strip visitor-sent
// region headers before setting its own values. No prefixes means no trust.
// ResolutionVersion defaults to a hash of this resolver's trust configuration.
func TrustedProxyRegionResolver(options TrustedProxyOptions) (func(*http.Request) (consent.Location, error), error) {
	if options.CountryHeader == "" {
		options.CountryHeader = "X-Pressprout-Country"
	}
	if options.SubdivisionHeader == "" {
		options.SubdivisionHeader = "X-Pressprout-Subdivision"
	}
	headerName := regexp.MustCompile(`^[A-Za-z0-9-]{1,64}$`)
	if !headerName.MatchString(options.CountryHeader) || !headerName.MatchString(options.SubdivisionHeader) || strings.EqualFold(options.CountryHeader, options.SubdivisionHeader) {
		return nil, errors.New("invalid region header configuration")
	}
	if options.ResolutionVersion != "" && !regexp.MustCompile(`^[A-Za-z0-9_-]{1,128}$`).MatchString(options.ResolutionVersion) {
		return nil, errors.New("invalid resolution version")
	}
	prefixes := make([]netip.Prefix, len(options.Prefixes))
	names := make([]string, len(prefixes))
	for i, prefix := range options.Prefixes {
		if !prefix.IsValid() {
			return nil, errors.New("invalid trusted proxy prefix")
		}
		prefixes[i] = prefix.Masked()
		names[i] = prefixes[i].String()
	}
	slices.Sort(names)
	version := options.ResolutionVersion
	if version == "" {
		b, _ := json.Marshal([]any{names, http.CanonicalHeaderKey(options.CountryHeader), http.CanonicalHeaderKey(options.SubdivisionHeader)})
		hash := sha256.Sum256(b)
		version = hex.EncodeToString(hash[:])
	}
	unknown := func() consent.Location { return consent.Location{Source: "unknown", ResolutionVersion: version} }
	return func(r *http.Request) (consent.Location, error) {
		peer, err := netip.ParseAddrPort(r.RemoteAddr)
		if err != nil {
			return unknown(), nil
		}
		trusted := false
		for _, prefix := range prefixes {
			if prefix.Contains(peer.Addr().Unmap()) {
				trusted = true
				break
			}
		}
		if !trusted {
			return unknown(), nil
		}
		countries := r.Header.Values(options.CountryHeader)
		subdivisions := r.Header.Values(options.SubdivisionHeader)
		if len(countries) != 1 || len(subdivisions) > 1 {
			return unknown(), nil
		}
		country := countries[0]
		subdivision := ""
		if len(subdivisions) == 1 {
			subdivision = subdivisions[0]
		}
		if !regexp.MustCompile(`^[A-Z]{2}$`).MatchString(country) || (subdivision != "" && (!regexp.MustCompile(`^[A-Z]{2}-[A-Z0-9]{1,3}$`).MatchString(subdivision) || !strings.HasPrefix(subdivision, country+"-"))) {
			return unknown(), nil
		}
		return consent.Location{Country: country, Subdivision: subdivision, Source: "trusted_proxy", ResolutionVersion: version}, nil
	}, nil
}
