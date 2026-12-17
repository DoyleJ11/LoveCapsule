import { View } from 'react-native';
import { Button, Copy, Glyph, Heading, Page, styles } from './cards';
export function AccessNotice({
  retry,
  close,
  revoked = false,
}: {
  retry: () => void;
  close: () => void;
  revoked?: boolean;
}) {
  return (
    <Page title="LoveCapsule">
      <View style={styles.middle}>
        <View style={styles.centered}>
          <Glyph name={revoked ? 'lock' : 'refresh'} size={32} />
        </View>
        <Heading center>{revoked ? 'Access has changed' : 'Can’t check access'}</Heading>
        <Copy muted center>
          {revoked
            ? 'This stop isn’t available. This page is no longer available to this account.'
            : 'Please reconnect and try again. You can keep using the rest of LoveCapsule.'}
        </Copy>
        <Button
          title={revoked ? 'Refresh' : 'Try again'}
          variant={revoked ? 'secondary' : 'primary'}
          icon="refresh"
          onPress={retry}
        />
        <Button
          title={revoked ? 'Return to stops' : 'Back to Home'}
          variant={revoked ? 'primary' : 'secondary'}
          quiet={!revoked}
          onPress={close}
        />
      </View>
    </Page>
  );
}
